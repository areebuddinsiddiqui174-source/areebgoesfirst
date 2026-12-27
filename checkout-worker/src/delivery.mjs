const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", {fatal:true});
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2,"0")).join("");
const unhex = s => Uint8Array.from(s.match(/../g), x => parseInt(x,16));
const id = (s,prefix) => typeof s === "string" && new RegExp("^"+prefix+"_[A-Za-z0-9]{1,80}$").test(s);
const claimsValid = c => c && Object.keys(c).length === 5 && id(c.order_id,"order") && id(c.payment_id,"pay") &&
  typeof c.nonce === "string" && /^[a-f0-9]{32}$/.test(c.nonce) && Number.isSafeInteger(c.expires_at) &&
  ["test","live"].includes(c.mode);
async function hmacKey(secret, usages) {
  if (typeof secret !== "string" || enc.encode(secret).length < 32) throw Error("invalid_token_key");
  return crypto.subtle.importKey("raw", enc.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, usages);
}
export async function issueToken(secret, claims) {
  if (!claimsValid(claims)) throw Error("invalid_claim");
  const body = hex(enc.encode(JSON.stringify(claims)));
  const key = await hmacKey(secret,["sign"]);
  return body+"."+hex(await crypto.subtle.sign("HMAC",key,enc.encode(body)));
}
export async function verifyToken(secret,token,now,mode) {
  if (typeof token !== "string" || token.length > 2048 || !/^(?:[0-9a-f]{2}){1,950}\.[0-9a-f]{64}$/.test(token)) return null;
  try {
    const [body,sig] = token.split(".");
    const key = await hmacKey(secret,["verify"]);
    if (!await crypto.subtle.verify("HMAC",key,unhex(sig),enc.encode(body))) return null;
    const c = JSON.parse(dec.decode(unhex(body)));
    return claimsValid(c) && c.mode === mode && c.expires_at > now ? c : null;
  } catch {return null;}
}
