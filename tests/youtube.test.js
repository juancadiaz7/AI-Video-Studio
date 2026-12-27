"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "studio-youtube-"));
process.env.STUDIO_SECRETS_DIR = path.join(tmp, "secrets");
process.env.STUDIO_YOUTUBE_DIR = path.join(tmp, "state");
process.env.STUDIO_STORE_DRIVER = "local";

const auth = require("../studio/youtube/auth");
const api = require("../studio/youtube/api");
const { publish, buildMetadata } = require("../studio/youtube/publish");
const { runYoutubeCommand } = require("../studio/youtube/cli");
const { parseArgs } = require("../studio/cli");

const CHANNEL = "UC0000000000000000000000";
const OTHER_CHANNEL = "UC1111111111111111111111";

const { loadConfig } = require("../studio/config");

loadConfig().youtube = {
  channelId: CHANNEL,
  defaultPrivacy: "private",
  categoryId: "27",
  madeForKids: null,
  containsSyntheticMedia: null,
};
const SECRET = "very-secret-client-secret";
const ALL_SCOPES = auth.SCOPES.join(" ");
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
const tokenFileDoc = () =>
  JSON.parse(fs.readFileSync(auth.tokenFile(), "utf8"));

function writeClient() {
  fs.mkdirSync(process.env.STUDIO_SECRETS_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(process.env.STUDIO_SECRETS_DIR, "youtube-oauth-client.json"),
    JSON.stringify({
      installed: {
        client_id: "cid.apps.googleusercontent.com",
        client_secret: SECRET,
        project_id: "p",
        redirect_uris: ["http://localhost"],
      },
    }),
  );
}
const resetSecrets = () => {
  fs.rmSync(process.env.STUDIO_SECRETS_DIR, { recursive: true, force: true });
  fs.rmSync(process.env.STUDIO_YOUTUBE_DIR, { recursive: true, force: true });
  writeClient();
};

/** Simulated browser: checks the authorisation URL and hits the loopback callback. */
const browser =
  (
    query = (u) => ({ state: u.searchParams.get("state"), code: "AUTH-CODE" }),
  ) =>
  async (url) => {
    const u = new URL(url);
    const redirect = new URL(u.searchParams.get("redirect_uri"));
    const res = await fetch(
      `${redirect.origin}/?${new URLSearchParams(query(u))}`,
    );
    await res.text();
    browser.last = u;
    return true;
  };

test("auth: loopback + PKCE + state + offline access; tokens saved without leaking them", async () => {
  resetSecrets();
  let tokenRequest;
  const fetchImpl = async (url, init) => {
    tokenRequest = {
      url: String(url),
      body: new URLSearchParams(String(init.body)),
    };
    return json({
      access_token: "ACCESS-1",
      refresh_token: "REFRESH-1",
      expires_in: 3599,
      scope: ALL_SCOPES,
      token_type: "Bearer",
    });
  };
  const res = await auth.authorize({ open: browser(), fetchImpl });
  const u = browser.last;
  assert.match(
    u.searchParams.get("redirect_uri"),
    /^http:\/\/127\.0\.0\.1:\d+$/,
  );
  assert.equal(u.searchParams.get("access_type"), "offline");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.ok(u.searchParams.get("code_challenge"));
  assert.ok(u.searchParams.get("state").length >= 40);
  assert.equal(u.searchParams.get("scope"), ALL_SCOPES);
  assert.ok(!url2str(u).includes(SECRET));
  assert.equal(tokenRequest.body.get("code"), "AUTH-CODE");
  assert.ok(
    tokenRequest.body.get("code_verifier"),
    "PKCE verifier sent on exchange",
  );
  assert.equal(res.scopes.length, 3);
  assert.equal(tokenFileDoc().credentials.refresh_token, "REFRESH-1");

  const lines = [];
  const st = await runYoutubeCommand({
    positional: ["youtube", "status"],
    flags: { json: true },
    log: (m) => lines.push(m),
  });
  assert.equal(st.authorised, true);
  assert.deepEqual(st.missingScopes, []);
  const printed = lines.join("\n");
  for (const s of ["ACCESS-1", "REFRESH-1", SECRET, "AUTH-CODE"])
    assert.ok(!printed.includes(s), `status must not print ${s}`);
});
const url2str = (u) => u.toString();

test("auth: a wrong state or a denied consent is rejected and nothing is saved", async () => {
  resetSecrets();
  const fetchImpl = async () => {
    throw new Error("the token endpoint must not be called");
  };
  await assert.rejects(
    auth.authorize({
      open: browser(() => ({ state: "forged", code: "X" })),
      fetchImpl,
    }),
    { code: "YOUTUBE_AUTH_STATE" },
  );
  await assert.rejects(
    auth.authorize({
      open: browser((u) => ({
        state: u.searchParams.get("state"),
        error: "access_denied",
      })),
      fetchImpl,
    }),
    { code: "YOUTUBE_AUTH_DENIED" },
  );
  assert.equal(fs.existsSync(auth.tokenFile()), false);
});

test("auth: refresh keeps the stored refresh token; invalid_grant marks the authorisation as revoked", async () => {
  resetSecrets();
  auth.saveCredentials(
    {
      access_token: "OLD",
      refresh_token: "REFRESH-1",
      expiry_date: Date.now() - 1000,
      scope: ALL_SCOPES,
    },
    { fresh: true },
  );
  const a = auth.getAuth({
    fetchImpl: async () =>
      json({
        access_token: "NEW",
        expires_in: 3600,
        scope: ALL_SCOPES,
        token_type: "Bearer",
      }),
  });
  assert.equal(await a.token(), "NEW");
  const doc = tokenFileDoc();
  assert.equal(doc.credentials.access_token, "NEW");
  assert.equal(doc.credentials.refresh_token, "REFRESH-1");

  auth.saveCredentials({ access_token: "OLD", expiry_date: Date.now() - 1000 });
  const b = auth.getAuth({
    fetchImpl: async () =>
      json(
        {
          error: "invalid_grant",
          error_description: "Token has been expired or revoked.",
        },
        400,
      ),
  });
  await assert.rejects(
    b.token(),
    (e) =>
      e.code === "YOUTUBE_AUTH_REVOKED" &&
      !JSON.stringify(e.toJSON()).includes("REFRESH-1"),
  );
  assert.ok(tokenFileDoc().revokedAt);
  assert.throws(() => auth.getAuth(), { code: "YOUTUBE_AUTH_REVOKED" });
  assert.equal(auth.authStatus().authorised, false);
});

// ---- channel guard and publishing -------------------------------------------------------------------------------

const fakeAuth = () => ({ token: async () => "T", invalidate() {} });
const channelBody = (id) =>
  json({
    items: [
      {
        id,
        snippet: { title: id === CHANNEL ? "PlotRush" : "Otro" },
        statistics: {
          viewCount: "10",
          videoCount: "2",
          hiddenSubscriberCount: true,
        },
        contentDetails: { relatedPlaylists: { uploads: "UU1" } },
      },
    ],
  });
const KIB = 1024;
function makeVideo(bytes = 600 * KIB) {
  const file = path.join(tmp, `v-${crypto.randomUUID()}.mp4`);
  fs.writeFileSync(file, crypto.randomBytes(bytes));
  return file;
}
const META = {
  title: "Momias: 5 curiosidades",
  tags: "historia,egipto",
  madeForKids: "no",
  synthetic: "no",
};

/** Simulated YouTube upload endpoint; `script(call)` may override the default behaviour of a PUT. */
function uploadServer({ channel = CHANNEL, script } = {}) {
  const s = {
    calls: [],
    received: Buffer.alloc(0),
    initiations: 0,
    metadata: null,
  };
  s.fetch = async (url, init = {}) => {
    url = String(url);
    s.calls.push({
      url,
      method: init.method || "GET",
      headers: init.headers || {},
    });
    if (url.includes("/channels?")) return channelBody(channel);
    if (url.startsWith("https://www.googleapis.com/upload/youtube/v3/videos")) {
      s.initiations++;
      s.metadata = JSON.parse(init.body);
      assert.match(url, /uploadType=resumable/);
      return new Response(null, {
        status: 200,
        headers: { location: "https://upload.example/session-1" },
      });
    }
    if (url === "https://upload.example/session-1") {
      const range = init.headers["Content-Range"];
      const override = script?.({ range, n: s.calls.length, s });
      if (override) return override;
      if (/^bytes \*\//.test(range))
        return s.received.length
          ? new Response(null, {
              status: 308,
              headers: { range: `bytes=0-${s.received.length - 1}` },
            })
          : new Response(null, { status: 308 });
      const [, start, end, total] = /bytes (\d+)-(\d+)\/(\d+)/
        .exec(range)
        .map(Number);
      assert.equal(start, s.received.length, "chunks are contiguous");
      s.received = Buffer.concat([s.received, Buffer.from(init.body)]);
      if (end + 1 < total)
        return new Response(null, {
          status: 308,
          headers: { range: `bytes=0-${end}` },
        });
      return json(
        {
          id: "VID-1",
          snippet: { channelId: channel },
          status: {
            privacyStatus: s.metadata.status.privacyStatus,
            uploadStatus: "uploaded",
          },
        },
        201,
      );
    }
    throw new Error(`unexpected ${url}`);
  };
  return s;
}

test("publish: the channel is verified first; a different channel blocks the upload", async () => {
  resetSecrets();
  const server = uploadServer({ channel: OTHER_CHANNEL });
  await assert.rejects(
    publish({
      ref: makeVideo(),
      metadata: META,
      apply: true,
      auth: fakeAuth(),
      fetchImpl: server.fetch,
    }),
    { code: "YOUTUBE_CHANNEL_MISMATCH" },
  );
  assert.equal(server.initiations, 0, "no upload session is opened");
  assert.equal(api.readState().channel.matches, false);
});

test("publish: resumable upload in chunks survives a network failure, persists the id and is not repeated", async () => {
  resetSecrets();
  const file = makeVideo();
  let failed = false;
  const server = uploadServer({
    script: ({ range }) => {
      if (!failed && /^bytes 262144-/.test(range)) {
        failed = true;
        throw new TypeError("fetch failed");
      }
    },
  });
  const logs = [];
  const rec = await publish({
    ref: file,
    metadata: META,
    apply: true,
    auth: fakeAuth(),
    fetchImpl: server.fetch,
    sleep: async () => {},
    chunkSize: 256 * KIB,
    log: (m) => logs.push(m),
  });
  assert.equal(rec.videoId, "VID-1");
  assert.ok(
    server.received.equals(fs.readFileSync(file)),
    "YouTube received the exact file",
  );
  assert.ok(
    server.calls.some((c) =>
      /^bytes \*\//.test(c.headers["Content-Range"] || ""),
    ),
    "status queried after the failure",
  );
  assert.deepEqual(server.metadata.status, {
    privacyStatus: "private",
    selfDeclaredMadeForKids: false,
    containsSyntheticMedia: false,
  });
  assert.deepEqual(server.metadata.snippet.tags, ["historia", "egipto"]);
  assert.ok(logs.some((l) => /100%/.test(l)));
  assert.ok(
    !logs.join("\n").includes("upload.example"),
    "the session URI is never printed",
  );
  assert.equal(
    fs.readdirSync(path.join(process.env.STUDIO_SECRETS_DIR, "youtube-uploads"))
      .length,
    0,
    "finished session removed",
  );

  const again = uploadServer();
  const res = await publish({
    ref: file,
    metadata: { ...META, title: "Otro título" },
    apply: true,
    auth: fakeAuth(),
    fetchImpl: again.fetch,
  });
  assert.equal(res.alreadyPublished, true);
  assert.equal(res.videoId, "VID-1");
  assert.equal(again.calls.length, 0, "no duplicate upload");
});

test("publish: an interrupted run resumes the same session in the next run without a new insert", async () => {
  resetSecrets();
  const file = makeVideo();
  const first = uploadServer({
    script: ({ range }) => {
      if (/^bytes 262144-/.test(range)) throw new Error("process killed");
    },
  });
  await assert.rejects(
    publish({
      ref: file,
      metadata: META,
      apply: true,
      auth: fakeAuth(),
      fetchImpl: first.fetch,
      sleep: async () => {},
      chunkSize: 256 * KIB,
    }),
    /process killed/,
  );
  assert.equal(first.initiations, 1);

  const second = uploadServer();
  second.received = first.received; // what YouTube already stored
  second.metadata = first.metadata;
  const rec = await publish({
    ref: file,
    metadata: META,
    apply: true,
    auth: fakeAuth(),
    fetchImpl: second.fetch,
    chunkSize: 256 * KIB,
  });
  assert.equal(second.initiations, 0, "the stored session is reused");
  assert.match(
    second.calls.find((c) => c.url.startsWith("https://upload.example"))
      .headers["Content-Range"],
    /^bytes \*\//,
  );
  assert.equal(rec.videoId, "VID-1");
  assert.ok(second.received.equals(fs.readFileSync(file)));
});

test("publish: dry run by default; audience and synthetic declarations are never assumed", async () => {
  resetSecrets();
  const file = makeVideo(1024);
  const plan = await publish({
    ref: file,
    metadata: META,
    fetchImpl: () => {
      throw new Error("no network in a dry run");
    },
  });
  assert.equal(plan.dryRun, true);
  assert.equal(plan.metadata.status.privacyStatus, "private");
  assert.throws(
    () => buildMetadata({ title: "x", synthetic: "no" }),
    /made-for-kids/,
  );
  assert.throws(
    () => buildMetadata({ title: "x", madeForKids: "no" }),
    /synthetic/,
  );
  assert.throws(() => buildMetadata({ ...META, title: "x".repeat(101) }), {
    code: "YOUTUBE_METADATA",
  });
  assert.throws(() => buildMetadata({ ...META, privacy: "hidden" }), {
    code: "YOUTUBE_METADATA",
  });
  assert.throws(() => buildMetadata({ ...META, title: "a <b>" }), {
    code: "YOUTUBE_METADATA",
  });
  assert.throws(
    () =>
      buildMetadata({
        ...META,
        tags: Array.from({ length: 60 }, (_, i) => `etiqueta ${i}`),
      }),
    /500/,
  );
  assert.equal(
    buildMetadata({ ...META, privacy: "unlisted", language: "es" }).snippet
      .defaultAudioLanguage,
    "es",
  );
});

test("cli: youtube options parse and are validated per sub-command", async () => {
  const { _: positional, flags } = parseArgs([
    "youtube",
    "publish",
    "x.mp4",
    "--made-for-kids",
    "no",
    "--synthetic=no",
    "--title",
    "Hola",
  ]);
  assert.deepEqual(positional, ["youtube", "publish", "x.mp4"]);
  assert.equal(flags["made-for-kids"], "no");
  await assert.rejects(
    runYoutubeCommand({
      positional: ["youtube", "channel"],
      flags: { apply: true },
    }),
    { code: "CLI_USAGE" },
  );
  await assert.rejects(
    runYoutubeCommand({ positional: ["youtube", "nope"], flags: {} }),
    { code: "CLI_USAGE" },
  );
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
