import sharp from "sharp";
import { type Harness, startApp } from "./harness";

/** What strangers try in a place that takes files. */
const HOSTILE: [name: string, type: string, body: string][] = [
  ["shell.php", "image/png", "<?php system($_GET['c']); ?>"],
  ["shell.php.jpg", "image/jpeg", "<?php system($_GET['c']); ?>"],
  ["page.html", "text/html", "<script>alert(1)</script>"],
  ["page.jpg", "image/jpeg", "<html><script>alert(1)</script></html>"],
  ["drawing.svg", "image/svg+xml", "<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>"],
  ["program.exe", "application/octet-stream", "MZ\u0090\u0000"],
  ["../../etc/passwd", "image/png", "root:x:0:0"],
  [".htaccess", "text/plain", "AddType application/x-httpd-php .jpg"],
];

describe("Files from outside", () => {
  let h: Harness;
  beforeAll(async () => void (h = await startApp()));
  beforeEach(() => h.reset());
  afterAll(() => h.app.close());

  it("keeps out of the media library what is not a picture, a film, a sound or a PDF", async () => {
    const { b } = await h.signedIn();
    const send = (name: string, contentType: string, body: Buffer) => b.agent.post("/api/media/upload").set("X-XSRF-TOKEN", b.token).attach("file", body, { filename: name, contentType });
    for (const [name, type, body] of HOSTILE) expect([name, (await send(name, type, Buffer.from(body))).status]).toEqual([name, 422]);
    expect(await h.db.media.count()).toBe(0);
    const picture = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#123456" } }).png().toBuffer();
    const { body } = await send("logo.png", "text/html", picture).expect(201);
    // Every picture is drawn again, so nothing hidden in the file comes along.
    expect(body).toMatchObject({ name: "logo.jpg", ext: "jpg" });
    const shown = await b.get(new URL(body.url).pathname).expect(200);
    expect(shown.headers).toMatchObject({ "content-type": "image/jpeg", "x-content-type-options": "nosniff" });
  });

  it("takes no file from somebody without an account, and shows no file of another workspace", async () => {
    const visitor = await h.browser();
    await visitor.agent.post("/api/media/upload").set("X-XSRF-TOKEN", visitor.token).attach("file", Buffer.from("x"), "x.pdf").expect(401);
    const { b } = await h.signedIn();
    const { body } = await b.agent.post("/api/media/upload").set("X-XSRF-TOKEN", b.token).attach("file", Buffer.from("%PDF-1.4"), "list.pdf").expect(201);
    const { b: other } = await h.signedIn("other@example.com");
    expect((await other.get("/api/media").expect(200)).text).not.toContain(body.id);
    await other.del(`/api/media/${body.id}`).expect(404);
    await b.get("/storage/media/..%2f..%2fpackage.json").expect(404);
  });

  it("believes only the servers in front of it about the address of a visitor", async () => {
    const { user } = await h.account("far@example.com");
    const b = await h.browser();
    // The first one is what the visitor wrote; the last two were added by our own servers.
    await b.agent.post("/api/auth/login").set("X-XSRF-TOKEN", b.token).set("X-Forwarded-For", "6.6.6.6, 5.5.5.5, 10.0.0.2").send({ email: user.email, password: "correct-horse" }).expect(200);
    expect((await h.db.sessions.findFirstOrThrow({ where: { user_id: user.id } })).ip_address).toBe("5.5.5.5");
  });
});
