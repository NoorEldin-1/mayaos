import dns from "dns/promises";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { isPrivateAddress, safeFetch } from "../src/common/ssrf";

describe("Requests to addresses that people give us", () => {
  let server: Server;
  let port: number;
  const asked = jest.fn();
  beforeAll(async () => {
    server = createServer((req, res) => {
      asked(req.url);
      res.end("inside");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
  });
  afterEach(() => {
    jest.restoreAllMocks();
    asked.mockClear();
  });
  afterAll(() => new Promise((done) => server.close(done)));

  it.each(["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "fd00::1", "64:ff9b::7f00:1", "2002:7f00:1::"])("knows that %s is not public", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });
  it.each(["8.8.8.8", "172.32.0.1", "2606:4700::1111"])("lets %s through", (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });

  it.each(["http://127.0.0.1", "http://localhost", "http://[::1]", "http://2130706433", "file:///etc/passwd", "gopher://example.com"])("refuses %s", async (url) => {
    await expect(safeFetch(url.startsWith("http") ? `${url}:${port}/` : url)).rejects.toMatchObject({ status: 422 });
    expect(asked).not.toHaveBeenCalled();
  });

  it("refuses a name that was public when it was checked and leads inside when it is opened", async () => {
    jest.spyOn(dns, "lookup").mockResolvedValue([{ address: "8.8.8.8", family: 4 }] as never);
    await expect(safeFetch(`http://localhost:${port}/`)).rejects.toMatchObject({ cause: { code: "EACCES" } });
    expect(asked).not.toHaveBeenCalled();
  });
});
