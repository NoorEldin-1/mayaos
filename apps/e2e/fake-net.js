// Loaded before the servers in tests. What they ask Meta about our own made-up page and number is answered by fake-ai.js; everything else goes its way.
const META = "https://graph.facebook.com/";
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" || input instanceof URL ? String(input) : null;
  return real(url?.startsWith(META) && url.includes("/trip") ? url.replace(META, "http://ai:4010/graph/") : input, init);
};
