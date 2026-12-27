import {test} from "node:test";
import assert from "node:assert/strict";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {fileURLToPath} from "node:url";
const site="https://areebuddinsiddiqui174-source.github.io";
const enc=new TextEncoder();
async function sign(secret,text) {
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return Buffer.from(await crypto.subtle.sign("HMAC",key,enc.encode(text))).toString("hex");
}
test("actual workerd HTTP / SQLite Durable Object; provider intercepted",async()=>{
 const key="fixture-secret",webhookKey="fixture-webhook";
 let calls=0, payment={id:"pay_runtime",order_id:"order_runtime",amount:420000,currency:"INR",amount_refunded:0,status:"authorized",captured:false};
 const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:"agf-test",
   modulesRoot:fileURLToPath(new URL("../src/",import.meta.url)),
   modules:["worker.mjs","delivery.mjs"].map(name=>({type:"ESModule",path:fileURLToPath(new URL("../src/"+name,import.meta.url))})),
   compatibilityDate:"2026-12-01",
   bindings:{ENV:"production",PAYMENT_MODE:"test",RAZORPAY_KEY_ID:"rzp_test_local",RAZORPAY_KEY_SECRET:key,RAZORPAY_WEBHOOK_SECRET:webhookKey,DELIVERY_TOKEN_SECRET:"runtime-fixture-delivery-key-at-least-32-bytes"},
   r2Buckets:{PAID_KIT:"fixture-private-kit"},
   durableObjects:{ORDERS:{className:"OrderLedger",useSQLite:true}},
   ratelimits:{ORDER_LIMIT:{namespace_id:"1001",simple:{limit:10,period:60}},VERIFY_LIMIT:{namespace_id:"1002",simple:{limit:30,period:60}}},
   outboundService:async req=>{
     calls++;
     assert.equal(req.headers.get("Authorization"),"Basic "+btoa("rzp_test_local:"+key));
     if(req.url==="https://api.razorpay.com/v1/orders"){
       const b=await req.json();
       return Response.json({id:"order_runtime",amount:b.amount,currency:b.currency,receipt:b.receipt,status:"created"});
     }
     if(req.url==="https://api.razorpay.com/v1/payments/pay_runtime")return Response.json(payment);
     throw Error("Unexpected outbound URL");
   }
 }]}));
 try {
   const post=(route,body,headers={})=>mf.dispatchFetch("https://worker.example/api/razorpay/"+route,{method:"POST",headers:{"Content-Type":"application/json",Origin:site,...headers},body:typeof body==="string"?body:JSON.stringify(body)});
   assert.equal((await post("create-order",{sku:"kit_1flow_inr"})).status,503);
   assert.equal(calls,0);
   const bucket=await mf.getR2Bucket("PAID_KIT","agf-test");
   await bucket.put("kit-1flow-v2.zip",new Uint8Array([1,2,3]));
   const order=await post("create-order",{sku:"kit_1flow_inr"});
   assert.equal(order.status,200,JSON.stringify({body:await order.clone().json(),calls}));assert.deepEqual(await order.json(),{order_id:"order_runtime",amount:420000,currency:"INR",key_id:"rzp_test_local"});
   const body={razorpay_order_id:"order_runtime",razorpay_payment_id:"pay_runtime",razorpay_signature:await sign(key,"order_runtime|pay_runtime"),sku:"kit_1flow_inr"};
   assert.equal((await post("verify",{...body,razorpay_signature:"0".repeat(64)})).status,401);
   assert.equal(calls,1);
   const pending=await post("verify",body);assert.equal(pending.status,202);
   payment={...payment,status:"captured",captured:true};
   const awaitingWebhook=await post("verify",body);assert.equal(awaitingWebhook.status,202);assert.equal((await awaitingWebhook.json()).status,"capture_webhook_pending");
   const raw=JSON.stringify({event:"payment.captured",payload:{payment:{entity:payment}}});
   const signature=await sign(webhookKey,raw);
   assert.equal((await post("webhook",raw,{"X-Razorpay-Signature":"0".repeat(64)})).status,401);
   const first=await post("webhook",raw,{"X-Razorpay-Signature":signature});
   assert.deepEqual(await first.json(),{received:true,duplicate:false});
   const replay=await post("webhook",raw,{"X-Razorpay-Signature":signature});
   assert.deepEqual(await replay.json(),{received:true,duplicate:true});
   const verified=await post("verify",body);assert.equal(verified.status,200);const token=await verified.json();assert.equal(token.verified,true);
   const forged=token.delivery_token.slice(0,-1)+(token.delivery_token.endsWith("a")?"b":"a");
   assert.equal((await post("redeem",{delivery_token:forged})).status,401);
   const concurrent=await Promise.all([post("redeem",{delivery_token:token.delivery_token}),post("redeem",{delivery_token:token.delivery_token})]);
   assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
   const downloaded=concurrent.find(r=>r.status===200);assert.deepEqual([...new Uint8Array(await downloaded.arrayBuffer())],[1,2,3]);
   assert.equal((await post("redeem",{delivery_token:token.delivery_token})).status,409);
   assert.equal((await post("create-order",{sku:"kit_1flow_inr"},{Origin:"https://evil.example"})).status,403);
   assert.ok([5,6].includes(calls));
   console.log("WORKERD PRIVATE DELIVERY: missing asset 503; order 200; bad HMAC 401; authorization + webhook pending 202; bad webhook 401; signed webhook idempotent; token 200; forged 401; concurrent redeem 200/409; replay 409; CORS 403; outbound calls "+calls);
 } finally {await mf.dispose();}
});
