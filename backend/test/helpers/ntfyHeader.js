// What a person reads from an ntfy Title or Message header: lib/ntfy.js sends anything beyond plain ASCII as an RFC 2047
// word (#1332), which ntfy decodes. A plain value is returned as it is, so a test of the words need not care which form
// travelled; ntfy-header-safety.test.js is what pins the form.
export function readNtfyHeader(value) {
  const word = /^=\?UTF-8\?B\?([A-Za-z0-9+/]+=*)\?=$/.exec(value ?? '');
  return word ? Buffer.from(word[1], 'base64').toString('utf8') : value;
}

// A request's headers with ntfy's two text headers decoded, for a test that searches what left the server for a name
// that must not be there: inside an encoded word the search would miss it and pass.
export function readNtfyHeaders(headers = {}) {
  const out = { ...headers };
  for (const key of ['Title', 'Message']) if (out[key] !== undefined) out[key] = readNtfyHeader(out[key]);
  return out;
}
