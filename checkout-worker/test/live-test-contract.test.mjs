import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {fileURLToPath} from "node:url";
import {makeCall,runAcceptance} from "../scripts/smoke-test.mjs";
const enc=new TextEncoder();
async function sig(secret,raw){
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return Buffer.from(await crypto.subtle.sign("HMAC",key,enc.encode(raw))).toString("hex");
}
test("operator-assisted acceptance runs both currencies through actual local workerd with intercepted Test provider",async()=>{
 const site="https://agf-razorpay-checkout-test.fixture.workers.dev",key="synthetic-key",wh="synthetic-webhook";
 let n=0,requests=0;const orders=new Map(),payments=new Map();
 const kit=new Uint8Array([80,75,3,4,12,34]),kitSha=createHash("sha256").update(kit).digest("hex");
 const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:"agf-fixture",
   modulesRoot:fileURLToPath(new URL("../src/",import.meta.url)),
   modules:["worker.mjs","delivery.mjs"].map(name=>({type:"ESModule",path:fileURLToPath(new URL("../src/"+name,import.meta.url))})),
   compatibilityDate:"2026-12-01",
   bindings:{ENV:"production",PAYMENT_MODE:"test",RAZORPAY_KEY_ID:"rzp_test_fixture",RAZORPAY_KEY_SECRET:key,RAZORPAY_WEBHOOK_SECRET:wh,DELIVERY_TOKEN_SECRET:"fixture-only-token-secret-32-bytes-long"},
   r2Buckets:{PAID_KIT:"fixture-private-kit"},
   durableObjects:{ORDERS:{className:"OrderLedger",useSQLite:true}},
   ratelimits:{ORDER_LIMIT:{namespace_id:"1001",simple:{limit:10,period:60}},VERIFY_LIMIT:{namespace_id:"1002",simple:{limit:30,period:60}}},
   outboundService:async req=>{
    requests++;assert.equal(req.headers.get("Authorization"),"Basic "+btoa("rzp_test_fixture:"+key));
    if(req.url==="https://api.razorpay.com/v1/orders"){
      const b=await req.json(),o={id:"order_fixture"+(++n),status:"created",amount:b.amount,currency:b.currency,receipt:b.receipt};orders.set(o.id,o);return Response.json(o);
    }
    const id=new URL(req.url).pathname.split("/").pop();assert.ok(payments.has(id),"unexpected provider call");return Response.json(payments.get(id));
   }
 }]}));
 try{
  const messages=[],call=makeCall(site,(u,o)=>mf.dispatchFetch(u,o));
  await runAcceptance({origin:site,call,kitSha,log:m=>messages.push(m),operator:{
   populate:async()=>{await (await mf.getR2Bucket("PAID_KIT","agf-fixture")).put("kit-1flow-v2.zip",kit);},
   authorize:async(order)=>{
    const p={id:"pay_fixture"+n,order_id:order.order_id,amount:order.amount,currency:order.currency,amount_refunded:0,status:"authorized",captured:false};payments.set(p.id,p);
    return {razorpay_order_id:order.order_id,razorpay_payment_id:p.id,razorpay_signature:await sig(key,order.order_id+"|"+p.id)};
   },
   capture:async(order)=>{const p=[...payments.values()].find(x=>x.order_id===order.order_id);Object.assign(p,{status:"captured",captured:true});},
   webhook:async(order)=>{const p=[...payments.values()].find(x=>x.order_id===order.order_id);const body=JSON.stringify({event:"payment.captured",payload:{payment:{entity:p}}});return {body,signature:await sig(wh,body)};}
  }});
  assert.equal(orders.size,2);assert.equal(payments.size,2);
  assert.ok(messages.at(-1).startsWith("TEST ACCEPTANCE PASS"));
  assert.ok(messages.filter(x=>x.includes("concurrent redemption 200/409")).length===2);
  console.log("LOCAL WORKERD ONLY: "+messages.length+" receipt lines; USD and INR Test fixture orders; "+requests+" intercepted provider calls; never deployed");
 }finally{await mf.dispose();}
});
