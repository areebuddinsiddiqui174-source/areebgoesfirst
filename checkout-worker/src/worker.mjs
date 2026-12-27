import {issueToken,verifyToken} from "./delivery.mjs";
const ORIGIN = "https://areebuddinsiddiqui174-source.github.io";
const KIT_KEY = "kit-1flow-v2.zip";
const TOKEN_TTL = 300_000;
const MAX_KIT_BYTES = 20 * 1024 * 1024;
const PRICE = Object.freeze({
  kit_1flow_usd: Object.freeze({ amount: 4900, currency: "USD" }),
  kit_1flow_inr: Object.freeze({ amount: 420000, currency: "INR" })
});
const routes = new Set(["/api/razorpay/create-order", "/api/razorpay/verify", "/api/razorpay/webhook", "/api/razorpay/redeem"]);
const encoder = new TextEncoder();
class Fault extends Error {
  constructor(status, code) { super(code); this.status = status; }
}
const fail = (status, code) => { throw new Fault(status, code); };
const isId = (str, prefix) => typeof str === "string" && new RegExp("^" + prefix + "_[A-Za-z0-9]{1,80}$").test(str);
function price(sku) { return typeof sku === "string" && Object.hasOwn(PRICE, sku) ? PRICE[sku] : fail(400, "unknown_sku"); }
function response(value, status = 200, origin = null) {
  const headers = new Headers({"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","vary":"Origin"});
  if (origin) headers.set("access-control-allow-origin", origin);
  return new Response(JSON.stringify(value), {status, headers});
}
function originAllowed(origin, env) {
  if (origin === ORIGIN) return true;
  if (env.ENV !== "dev" || !origin) return false;
  try {
    const u = new URL(origin);
    return u.origin === origin && u.protocol === "http:" && ["localhost","127.0.0.1"].includes(u.hostname);
  } catch { return false; }
}
function config(env) {
  if (!["test","live"].includes(env.PAYMENT_MODE) || typeof env.RAZORPAY_KEY_ID !== "string" ||
      !env.RAZORPAY_KEY_ID.startsWith("rzp_" + env.PAYMENT_MODE + "_") ||
      !env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_WEBHOOK_SECRET || !env.ORDERS || !env.PAID_KIT ||
      typeof env.DELIVERY_TOKEN_SECRET !== "string" || encoder.encode(env.DELIVERY_TOKEN_SECRET).length < 32 ||
      env.DELIVERY_TOKEN_SECRET === env.RAZORPAY_KEY_SECRET || env.DELIVERY_TOKEN_SECRET === env.RAZORPAY_WEBHOOK_SECRET) fail(502, "checkout_unavailable");
}
async function bytes(request, max) {
  if (!request.body) fail(400, "missing_body");
  const type = request.headers.get("content-type") || "";
  if (type.split(";")[0].trim().toLowerCase() !== "application/json") fail(400, "expected_json");
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > max)) fail(413, "body_too_large");
  const reader = request.body.getReader(), parts = []; let size = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) { await reader.cancel(); fail(413, "body_too_large"); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const raw = new Uint8Array(size); let offset = 0;
  for (const p of parts) {raw.set(p, offset); offset += p.length;}
  return raw;
}
function parse(raw) {
  try {
    const obj = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(raw));
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) fail(400, "invalid_json");
    return obj;
  } catch { fail(400, "invalid_json"); }
}
function exact(obj, fields) {
  if (Object.keys(obj).length !== fields.length || !fields.every(k => Object.hasOwn(obj, k))) fail(400, "unexpected_fields");
}
async function validHmac(secret, raw, hex) {
  if (typeof hex !== "string" || !/^[a-fA-F0-9]{64}$/.test(hex)) return false;
  const sig = Uint8Array.from(hex.match(/../g), x => parseInt(x, 16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["verify"]);
  // Native HMAC verification avoids JS variable-time string comparison.
  return crypto.subtle.verify("HMAC", key, sig, raw);
}
async function razor(env, path, body) {
  let res;
  try {
    res = await fetch("https://api.razorpay.com/v1" + path, {
      method: body ? "POST" : "GET",
      headers: {authorization: "Basic " + btoa(env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET),
        ...(body ? {"content-type":"application/json"} : {})},
      ...(body ? {body:JSON.stringify(body)} : {}),
      redirect:"manual", signal:AbortSignal.timeout(10000)
    });
    if (!res.ok) fail(502, "provider_unavailable");
    const data = await res.json();
    if (!data || typeof data !== "object") fail(502,"provider_invalid_response");
    return data;
  } catch { fail(502,"provider_unavailable"); }
}
async function ledger(env, id, action, value = {}) {
  const stub = env.ORDERS.get(env.ORDERS.idFromName(id));
  const result = await stub.fetch("https://ledger.internal/" + action, {method:"POST", body:JSON.stringify(value)});
  const data = await result.json();
  if (!result.ok && result.status !== 404) fail(502,"ledger_unavailable");
  return result.status === 404 ? null : data;
}
const paymentMatches = (p, order, paymentId) =>
  p && p.id === paymentId && p.order_id === order.id && p.amount === order.amount &&
  p.currency === order.currency && p.amount_refunded === 0;
async function rate(env, req, binding) {
  if (!env[binding]) fail(502, "checkout_unavailable");
  const key = req.headers.get("CF-Connecting-IP") || "unknown";
  const result = await env[binding].limit({key});
  if (!result.success) fail(429,"rate_limited");
}
async function create(request, env) {
  const obj = parse(await bytes(request, 2048));
  exact(obj, ["sku"]); const p = price(obj.sku);
  await rate(env,request,"ORDER_LIMIT");
  const kit = await env.PAID_KIT.head(KIT_KEY);
  if (!kit || !Number.isSafeInteger(kit.size) || kit.size < 1 || kit.size > MAX_KIT_BYTES) fail(503,"private_kit_unavailable");
  const receipt = "agf_" + crypto.randomUUID().replace(/-/g,"");
  const order = await razor(env, "/orders", {...p, receipt, notes:{sku:obj.sku}});
  if (!isId(order.id,"order") || order.amount !== p.amount || order.currency !== p.currency || order.receipt !== receipt || order.status !== "created") fail(502,"provider_invalid_order");
  const initialized = await ledger(env,order.id,"init",{id:order.id,sku:obj.sku,...p});
  if (!initialized?.initialized) fail(502,"ledger_unavailable");
  return {order_id:order.id,...p,key_id:env.RAZORPAY_KEY_ID};
}
async function verify(request, env) {
  const obj = parse(await bytes(request, 4096));
  exact(obj,["razorpay_order_id","razorpay_payment_id","razorpay_signature","sku"]);
  const {razorpay_order_id:id,razorpay_payment_id:pid,razorpay_signature:sig,sku} = obj;
  price(sku);
  if (!isId(id,"order") || !isId(pid,"pay")) fail(400,"invalid_payment_ids");
  await rate(env,request,"VERIFY_LIMIT");
  const order = await ledger(env,id,"get");
  if (!order || order.sku !== sku) fail(403,"order_mismatch");
  if (!await validHmac(env.RAZORPAY_KEY_SECRET,encoder.encode(order.id+"|"+pid),sig)) fail(401,"invalid_signature");
  const p = await razor(env,"/payments/"+pid);
  if (!paymentMatches(p,order,pid)) fail(403,"payment_mismatch");
  if (p.status === "authorized") return {verified:false,status:"authorized",pending:true};
  if (p.status !== "captured" || p.captured !== true) fail(403,"payment_not_captured");
  if (!order.webhook_at || order.payment_id !== pid) return {verified:false,status:"capture_webhook_pending",pending:true};
  const issued = await ledger(env,id,"issue",{payment_id:pid,mode:env.PAYMENT_MODE});
  if (issued?.state !== "issued") fail(409,"delivery_unavailable_contact_support");
  const token = await issueToken(env.DELIVERY_TOKEN_SECRET,issued.claim);
  return {verified:true,delivery_url:new URL("/api/razorpay/redeem",request.url).href,delivery_token:token,
    expires_at:issued.claim.expires_at};
}
async function webhook(request, env) {
  const raw = await bytes(request, 65536);
  if (!await validHmac(env.RAZORPAY_WEBHOOK_SECRET,raw,request.headers.get("X-Razorpay-Signature"))) fail(401,"invalid_webhook_signature");
  const event = parse(raw);
  if (event.event !== "payment.captured") return {received:true,ignored:true};
  const p = event.payload?.payment?.entity;
  if (!p || !isId(p.id,"pay") || !isId(p.order_id,"order") || p.status !== "captured" || p.captured !== true) fail(400,"invalid_capture_event");
  const order = await ledger(env,p.order_id,"get");
  // Ignore unrelated merchant payments rather than trying to fulfill them.
  if (!order) return {received:true,ignored:true};
  if (!paymentMatches(p,order,p.id)) fail(403,"payment_mismatch");
  const recorded = await ledger(env,p.order_id,"capture",{payment_id:p.id});
  if (!recorded) fail(502,"ledger_unavailable");
  return {received:true,duplicate:recorded.duplicate};
}
async function redeem(request,env,allow) {
  const obj = parse(await bytes(request,4096));
  exact(obj,["delivery_token"]);
  await rate(env,request,"VERIFY_LIMIT");
  const claim = await verifyToken(env.DELIVERY_TOKEN_SECRET,obj.delivery_token,Date.now(),env.PAYMENT_MODE);
  if (!claim) fail(401,"invalid_or_expired_delivery_token");
  const order = await ledger(env,claim.order_id,"get");
  if (!order || order.payment_id !== claim.payment_id || !order.webhook_at ||
      order.delivery?.nonce !== claim.nonce || order.delivery?.expires_at !== claim.expires_at ||
      order.delivery?.mode !== claim.mode || order.delivery?.consumed_at) fail(409,"delivery_unavailable_contact_support");
  // Recheck provider on redemption to deny refunded or reversed payments.
  const payment = await razor(env,"/payments/"+claim.payment_id);
  if (!paymentMatches(payment,order,claim.payment_id) || payment.status !== "captured" || payment.captured !== true) fail(403,"payment_not_captured");
  // Read the private fixed object fully before consuming the one-use token.
  const object = await env.PAID_KIT.get(KIT_KEY);
  if (!object || !Number.isSafeInteger(object.size) || object.size < 1 || object.size > MAX_KIT_BYTES) fail(503,"private_kit_unavailable");
  const data = await object.arrayBuffer();
  if (data.byteLength !== object.size) fail(503,"private_kit_unavailable");
  const used = await ledger(env,claim.order_id,"redeem",claim);
  if (used?.state !== "consumed") fail(409,"delivery_unavailable_contact_support");
  return new Response(data,{status:200,headers:{
    "content-type":"application/zip","content-disposition":'attachment; filename="agf-1flow-verification-kit.zip"',
    "cache-control":"private, no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff",
    "access-control-allow-origin":allow,"vary":"Origin"
  }});
}
export class OrderLedger {
  constructor(ctx) { this.storage = ctx.storage; }
  async fetch(request) {
    if (request.method !== "POST") return response({error:"method_not_allowed"},405);
    const path = new URL(request.url).pathname;
    const value = await request.json();
    if (path === "/get") {
      const rec = await this.storage.get("order");
      return rec ? response(rec) : response({error:"unknown_order"},404);
    }
    // Durable Object transaction serializes verification and webhook races;
    // payment ID, not mutable event header, is the deduplication identity.
    return this.storage.transaction(async tx => {
      const rec = await tx.get("order");
      if (path === "/init") {
        if (rec) return response({error:"order_exists"},409);
        await tx.put("order",value);
        return response({initialized:true});
      }
      if (!rec) return response({error:"unknown_order"},404);
      if (path === "/issue") {
        if (!rec.webhook_at || rec.payment_id !== value.payment_id || !["test","live"].includes(value.mode)) return response({state:"denied"});
        let d = rec.delivery;
        if (d?.consumed_at || (d && (d.mode !== value.mode || d.expires_at <= Date.now()))) return response({state:"denied"});
        if (!d) {
          d = {order_id:rec.id,payment_id:rec.payment_id,nonce:crypto.randomUUID().replace(/-/g,""),
            expires_at:Date.now()+TOKEN_TTL,mode:value.mode};
          await tx.put("order",{...rec,delivery:d});
        }
        return response({state:"issued",claim:d});
      }
      if (path === "/redeem") {
        const d = rec.delivery;
        if (!rec.webhook_at || !d || d.consumed_at || d.expires_at <= Date.now() ||
            !["order_id","payment_id","nonce","expires_at","mode"].every(k=>d[k]===value[k])) return response({state:"denied"});
        await tx.put("order",{...rec,delivery:{...d,consumed_at:Date.now()}});
        return response({state:"consumed"});
      }
      if (path !== "/capture") return response({error:"not_found"},404);
      if (rec.payment_id) {
        if (rec.payment_id !== value.payment_id) return response({error:"payment_conflict"},409);
        // Older ledger entries may predate the signed-webhook marker.
        if (!rec.webhook_at) await tx.put("order",{...rec,webhook_at:new Date().toISOString()});
        return response({duplicate:true});
      }
      await tx.put("order",{...rec,payment_id:value.payment_id,captured_at:new Date().toISOString(),webhook_at:new Date().toISOString()});
      return response({duplicate:false});
    });
  }
}
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    const origin = request.headers.get("Origin");
    const allow = originAllowed(origin, env) ? origin : null;
    const web = path === "/api/razorpay/webhook";
    try {
      if (!routes.has(path)) fail(404,"not_found");
      // Browser routes require a permitted origin. Webhooks are signed server-to-server.
      if ((!web && !allow) || (web && origin && !allow)) fail(403,"origin_forbidden");
      if (request.method === "OPTIONS" && !web) {
        if (request.headers.get("Access-Control-Request-Method") !== "POST") fail(403,"preflight_forbidden");
        const requested = (request.headers.get("Access-Control-Request-Headers") || "").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
        if (requested.some(h=>h !== "content-type")) fail(403,"preflight_forbidden");
        return new Response(null,{status:204,headers:{"access-control-allow-origin":allow,"access-control-allow-methods":"POST","access-control-allow-headers":"Content-Type","access-control-max-age":"600","vary":"Origin, Access-Control-Request-Method, Access-Control-Request-Headers"}});
      }
      if (request.method !== "POST") fail(405,"method_not_allowed");
      config(env);
      if (path.endsWith("/redeem")) return await redeem(request,env,allow);
      const result = await (web ? webhook(request,env) : path.endsWith("/verify") ? verify(request,env) : create(request,env));
      return response(result,result.pending ? 202 : 200,allow);
    } catch(e) {
      return response({error:e instanceof Fault ? e.message : "checkout_unavailable"},e instanceof Fault ? e.status : 502,allow);
    }
  }
};
