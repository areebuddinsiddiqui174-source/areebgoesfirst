import {test,beforeEach,afterEach} from "node:test";
import assert from "node:assert/strict";
import worker,{OrderLedger} from "../src/worker.mjs";
const SITE = "https://areebuddinsiddiqui174-source.github.io";
const enc = new TextEncoder();
async function hmac(secret,data) {
  const key = await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return Buffer.from(await crypto.subtle.sign("HMAC",key,typeof data === "string" ? enc.encode(data) : data)).toString("hex");
}
let env,api,records,payment,orderFields,originalFetch,limitSuccess, counter;
const dl="synthetic-delivery-secret-32-byte-minimum";
const keyId = "rzp_test_fixture", key = "synthetic-key-only", wh = "synthetic-webhook-only";
function storage() {
  let map = new Map(), chain = Promise.resolve();
  return {get: async k=>structuredClone(map.get(k)),put:async(k,v)=>map.set(k,structuredClone(v)),
    transaction(fn) {const work=chain.then(async()=>{const copy=new Map(map);
      const value=await fn({get:async k=>structuredClone(copy.get(k)),put:async(k,v)=>copy.set(k,structuredClone(v))});
      map=copy;return value;});chain=work.catch(()=>{});return work;},
    values:()=>[...map.values()]};
}
beforeEach(()=>{
  originalFetch=globalThis.fetch;api=[];records=new Map();limitSuccess=true;counter=0;orderFields={};
  payment={id:"pay_fixture",order_id:"order_test1",amount:4900,currency:"USD",amount_refunded:0,status:"captured",captured:true};
  const limiter={limit:async()=>({success:limitSuccess})};
  env={ENV:"production",PAYMENT_MODE:"test",RAZORPAY_KEY_ID:keyId,RAZORPAY_KEY_SECRET:key,RAZORPAY_WEBHOOK_SECRET:wh,DELIVERY_TOKEN_SECRET:dl,PAID_KIT:{head:async()=>({size:3}),get:async()=>({size:3,arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer})},
    ORDER_LIMIT:limiter,VERIFY_LIMIT:limiter,ORDERS:{idFromName:id=>id,get(id) {
      if(!records.has(id))records.set(id,storage());
      return {fetch:(url,init)=>new OrderLedger({storage:records.get(id)}).fetch(new Request(url,init))};
    }}};
  globalThis.fetch=async(url,init)=>{
    assert.equal(init.headers.authorization,"Basic "+btoa(keyId+":"+key));
    assert.equal(init.redirect,"manual");
    const body=init.body?JSON.parse(init.body):null;
    api.push({url,body,method:init.method});
    if(url==="https://api.razorpay.com/v1/orders"){
      return Response.json({id:"order_test"+(++counter),amount:body.amount,currency:body.currency,receipt:body.receipt,status:"created",...orderFields});
    }
    if(url==="https://api.razorpay.com/v1/payments/pay_fixture")return Response.json(payment);
    throw Error("unexpected external URL");
  };
});
afterEach(()=>{globalThis.fetch=originalFetch;});
function call(route,body,{origin=SITE,method="POST",headers={},raw=false}={}) {
  return worker.fetch(new Request("https://worker.example/api/razorpay/"+route,{method,
    headers:{"Content-Type":"application/json",...(origin===null?{}:{Origin:origin}),...headers},
    ...(method==="POST"?{body:raw?body:JSON.stringify(body)}:{})}),env);
}
const read=async r=>({status:r.status,body:await r.json(),origin:r.headers.get("access-control-allow-origin")});
async function create(sku="kit_1flow_usd") {return read(await call("create-order",{sku}));}
async function verifyBody(changes={}) {
  return {razorpay_order_id:"order_test1",razorpay_payment_id:"pay_fixture",
    razorpay_signature:await hmac(key,"order_test1|pay_fixture"),sku:"kit_1flow_usd",...changes};
}
async function captureEvent(changes={},event="payment.captured",origin=null,signature=null){
  const body=JSON.stringify({event,payload:{payment:{entity:{...payment,...changes}}}},null,2);
  return call("webhook",body,{origin,raw:true,headers:{"X-Razorpay-Signature":signature??await hmac(wh,body),"X-Razorpay-Event-Id":"fixture-event"}});
}
test("USD price is server-owned, exact response, receipt persisted",async()=>{
  const r=await create(); assert.equal(r.status,200);assert.deepEqual(r.body,{order_id:"order_test1",amount:4900,currency:"USD",key_id:keyId});
  assert.deepEqual(api[0].body.notes,{sku:"kit_1flow_usd"});assert.match(api[0].body.receipt,/^agf_[a-f0-9]{32}$/);
  assert.equal(records.get("order_test1").values()[0].sku,"kit_1flow_usd");
});
test("INR amount 420000",async()=>{assert.deepEqual((await create("kit_1flow_inr")).body,{order_id:"order_test1",amount:420000,currency:"INR",key_id:keyId});});
for(const sku of ["other","__proto__","constructor",null])test("unknown SKU "+sku,async()=>{assert.equal((await create(sku)).status,400);assert.equal(api.length,0);});
for(const payload of [{sku:"kit_1flow_usd",amount:1},{sku:"kit_1flow_usd",currency:"INR"},{sku:"kit_1flow_inr",foo:1}])
  test("tampered body "+JSON.stringify(payload),async()=>{assert.equal((await call("create-order",payload)).status,400);assert.equal(api.length,0);});
test("provider order amount mismatch rejected",async()=>{orderFields.amount=1;assert.equal((await create()).status,502);assert.equal(records.size,0);});
test("provider order receipt mismatch rejected",async()=>{orderFields.receipt="other";assert.equal((await create()).status,502);});
test("captured payment without webhook stays pending",async()=>{
  await create();const r=await read(await call("verify",await verifyBody()));assert.equal(r.status,202);
  assert.deepEqual(r.body,{verified:false,status:"capture_webhook_pending",pending:true});
});
test("valid HMAC + captured webhook yields signed private token",async()=>{
  await create();assert.equal((await captureEvent()).status,200);const r=await read(await call("verify",await verifyBody()));assert.equal(r.status,200);
  assert.equal(r.body.verified,true);assert.equal(r.body.delivery_url,"https://worker.example/api/razorpay/redeem");assert.match(r.body.delivery_token,/^[0-9a-f]+\.[0-9a-f]{64}$/);
  assert.equal(records.get("order_test1").values()[0].payment_id,"pay_fixture");assert.equal(api[1].url,"https://api.razorpay.com/v1/payments/pay_fixture");
});
test("invalid HMAC never calls payment API",async()=>{await create();assert.equal((await call("verify",await verifyBody({razorpay_signature:"0".repeat(64)}))).status,401);assert.equal(api.length,1);});
test("wrong SKU cannot verify cheap or unrelated order",async()=>{await create();assert.equal((await call("verify",await verifyBody({sku:"kit_1flow_inr"}))).status,403);assert.equal(api.length,1);});
test("unknown order fails closed",async()=>{assert.equal((await call("verify",await verifyBody())).status,403);assert.equal(api.length,0);});
for(const change of [{amount:1},{currency:"INR"},{order_id:"order_wrong"},{id:"pay_wrong"},{amount_refunded:100},{captured:false},{status:"failed"}])
  test("provider payment mismatch "+JSON.stringify(change),async()=>{await create();Object.assign(payment,change);assert.equal((await call("verify",await verifyBody())).status,403);});
test("authorized payment is pending, not delivered",async()=>{await create();payment.status="authorized";payment.captured=false;const r=await read(await call("verify",await verifyBody()));assert.equal(r.status,202);assert.deepEqual(r.body,{verified:false,status:"authorized",pending:true});assert.equal(records.get("order_test1").values()[0].payment_id,undefined);});
test("valid raw webhook and duplicate replay",async()=>{await create();assert.deepEqual((await read(await captureEvent())).body,{received:true,duplicate:false});assert.deepEqual((await read(await captureEvent())).body,{received:true,duplicate:true});assert.equal(api.length,1);});
test("invalid webhook signature",async()=>{await create();assert.equal((await captureEvent({},"payment.captured",null,"0".repeat(64))).status,401);assert.equal(records.get("order_test1").values()[0].payment_id,undefined);});
test("raw body whitespace changes invalidate signature",async()=>{const body=JSON.stringify({event:"payment.captured"});const r=await call("webhook",body+" ",{raw:true,origin:null,headers:{"X-Razorpay-Signature":await hmac(wh,body)}});assert.equal(r.status,401);});
test("valid non-capture event ignored",async()=>{assert.deepEqual((await read(await captureEvent({},"payment.authorized"))).body,{received:true,ignored:true});});
test("unrelated capture event ignored",async()=>{assert.deepEqual((await read(await captureEvent())) .body,{received:true,ignored:true});});
test("webhook mismatch rejects",async()=>{await create();assert.equal((await captureEvent({amount:42})).status,403);});
test("webhook and browser verify race store one receipt",async()=>{await create();const b=await verifyBody();const [a,c]=await Promise.all([captureEvent(),call("verify",b)]);assert.equal(a.status,200);assert.ok([200,202].includes(c.status));const before=records.get("order_test1").values()[0].captured_at;assert.equal((await captureEvent()).status,200);assert.equal(records.get("order_test1").values()[0].captured_at,before);});
test("second distinct payment cannot overwrite captured record",async()=>{await create();assert.equal((await captureEvent()).status,200);assert.equal((await captureEvent({id:"pay_second"})).status,502);assert.equal(records.get("order_test1").values()[0].payment_id,"pay_fixture");});
for(const origin of [null,"https://evil.example","https://areebuddinsiddiqui174-source.github.io.evil.test","http://localhost:3000","http://127.0.0.1:3000","null"])
  test("production CORS rejection "+origin,async()=>{const r=await call("create-order",{sku:"kit_1flow_usd"},{origin});assert.equal(r.status,403);assert.equal(r.headers.get("access-control-allow-origin"),null);assert.equal(api.length,0);});
test("strict accepted CORS preflight",async()=>{const r=await call("create-order",null,{method:"OPTIONS",headers:{"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"Content-Type"}});assert.equal(r.status,204);assert.equal(r.headers.get("access-control-allow-origin"),SITE);assert.equal(r.headers.get("access-control-allow-methods"),"POST");});
test("reject unexpected preflight headers",async()=>{assert.equal((await call("create-order",null,{method:"OPTIONS",headers:{"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"Authorization"}})).status,403);});
test("dev loopback only",async()=>{env.ENV="dev";assert.equal((await call("create-order",{sku:"kit_1flow_usd"},{origin:"http://localhost:8000"})).status,200);assert.equal((await call("create-order",{sku:"kit_1flow_usd"},{origin:"http://127.0.0.1:8080"})).status,200);assert.equal((await call("create-order",{sku:"kit_1flow_usd"},{origin:"http://localhost.evil:8000"})).status,403);});
test("live key cannot be used in test mode",async()=>{env.RAZORPAY_KEY_ID="rzp_live_fixture";assert.equal((await create()).status,502);assert.equal(api.length,0);});
test("missing secret fails closed",async()=>{delete env.RAZORPAY_KEY_SECRET;assert.equal((await create()).status,502);});
test("rate limit stops provider calls",async()=>{limitSuccess=false;assert.equal((await create()).status,429);assert.equal(api.length,0);});
test("oversized body rejected",async()=>{assert.equal((await call("create-order",{sku:"x".repeat(4096)})).status,413);assert.equal(api.length,0);});
test("bad JSON rejected",async()=>{assert.equal((await call("create-order","{",{raw:true})).status,400);});
test("provider failure sanitized and no retry",async()=>{let attempts=0;globalThis.fetch=async()=>{attempts++;return Response.json({secret:key},{status:500});};const r=await read(await call("create-order",{sku:"kit_1flow_usd"}));assert.deepEqual(r.body,{error:"provider_unavailable"});assert.equal(attempts,1);});
test("GET rejected",async()=>{assert.equal((await call("create-order",null,{method:"GET"})).status,405);});
test("checkout response not cached",async()=>{const r=await call("create-order",{sku:"kit_1flow_usd"});assert.equal(r.headers.get("cache-control"),"no-store");});

async function token() {
  await create();assert.equal((await captureEvent()).status,200);
  return (await read(await call("verify",await verifyBody()))).body.delivery_token;
}
test("valid signed token downloads exactly once, no static redirect",async()=>{
 const t=await token();assert.equal((await read(await call("verify",await verifyBody()))).body.delivery_token,t);
 const r=await call("redeem",{delivery_token:t});assert.equal(r.status,200);
 assert.equal(r.headers.get("content-type"),"application/zip");assert.equal(r.headers.get("cache-control"),"private, no-store");
 assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],[1,2,3]);
 assert.equal((await call("redeem",{delivery_token:t})).status,409);assert.equal((await call("verify",await verifyBody())).status,409);
});
test("concurrent redeem passes only one download",async()=>{
 const t=await token();const both=await Promise.all([call("redeem",{delivery_token:t}),call("redeem",{delivery_token:t})]);assert.deepEqual(both.map(x=>x.status).sort(),[200,409]);
});
test("forged token rejects before provider read",async()=>{
 const t=await token(), num=api.length;assert.equal((await call("redeem",{delivery_token:t.slice(0,-1)+(t.endsWith("a")?"b":"a")})).status,401);assert.equal(api.length,num);
});
test("expired token cannot download even if signed",async()=>{
 const t=await token();const now=Date.now;Date.now=()=>now()+300001;
 try{assert.equal((await call("redeem",{delivery_token:t})).status,401);}finally{Date.now=now;}
});
test("missing private asset doesn't consume token",async()=>{
 const t=await token(), bucket=env.PAID_KIT;env.PAID_KIT={get:async()=>null};
 assert.equal((await call("redeem",{delivery_token:t})).status,503);env.PAID_KIT=bucket;assert.equal((await call("redeem",{delivery_token:t})).status,200);
});
test("refunded payment blocks redemption",async()=>{
 const t=await token();payment.amount_refunded=1;assert.equal((await call("redeem",{delivery_token:t})).status,403);
});
test("redeem origin must be approved",async()=>{
 const t=await token();assert.equal((await call("redeem",{delivery_token:t},{origin:"https://evil.example"})).status,403);
});
test("legacy static kit URL not a Worker route",async()=>{assert.equal((await worker.fetch(new Request("https://worker.example/areebgoesfirst/kit-1flow-v1-9x7k2p/"),env)).status,404);});
test("missing or reused delivery key fails closed",async()=>{delete env.DELIVERY_TOKEN_SECRET;assert.equal((await create()).status,502);env.DELIVERY_TOKEN_SECRET=key;assert.equal((await create()).status,502);});

test("private kit missing at order creation prevents provider call",async()=>{env.PAID_KIT={head:async()=>null};assert.equal((await create()).status,503);assert.equal(api.length,0);});
