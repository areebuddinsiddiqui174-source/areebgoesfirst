import {createHash} from "node:crypto";
import {readFile,writeFile,stat,mkdir} from "node:fs/promises";
import {resolve} from "node:path";
import {createInterface} from "node:readline/promises";
import {pathToFileURL} from "node:url";
const ORIGIN="https://areebuddinsiddiqui174-source.github.io";
const PRICES={kit_1flow_usd:{amount:4900,currency:"USD"},kit_1flow_inr:{amount:420000,currency:"INR"}};
const hex64=x=>typeof x==="string" && /^[a-fA-F0-9]{64}$/.test(x);
const id=(x,p)=>typeof x==="string" && new RegExp("^"+p+"_[A-Za-z0-9]{1,80}$").test(x);
export function testOrigin(raw){
 const u=new URL(raw);
 if (u.origin!==raw || u.port!=="" || u.username || u.password || u.protocol!=="https:" || !/^agf-razorpay-checkout-test\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname)) throw Error("TEST_WORKER_URL must be the exact dedicated Test workers.dev origin");
 return u.origin;
}
function check(ok,label){if(!ok)throw Error("NO-GO: "+label);}
async function json(response,code,label){
 check(response.status===code,label+" expected HTTP "+code+", got "+response.status);
 try{return await response.json();}catch{throw Error("NO-GO: "+label+" invalid JSON");}
}
export function makeCall(url,fetcher=fetch){
 const origin=testOrigin(url);
 return (route,body,opts={})=>{const headers={"Content-Type":"application/json",Origin:ORIGIN,...opts.headers};
   if(headers.Origin==="")delete headers.Origin;
   return fetcher(origin+"/api/razorpay/"+route,{
   method:opts.method??"POST",headers,
   ...((opts.method??"POST")==="POST"?{body:typeof body==="string"?body:JSON.stringify(body)}:{}),
   redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000)
 });};
}
function payment(receipt,order,sku){
 check(receipt && id(receipt.razorpay_order_id,"order") && receipt.razorpay_order_id===order.order_id &&
   id(receipt.razorpay_payment_id,"pay") && hex64(receipt.razorpay_signature),"matching genuine Test modal callback required");
 return {razorpay_order_id:receipt.razorpay_order_id,razorpay_payment_id:receipt.razorpay_payment_id,razorpay_signature:receipt.razorpay_signature,sku};
}
export async function runAcceptance({origin,call,operator,kitSha,log=console.log}){
 const url=testOrigin(origin);check(hex64(kitSha),"expected synthetic kit SHA-256 required");
 const yes=(label)=>log("PASS "+label);
 let r=await call("create-order",{sku:"kit_1flow_usd"},{headers:{Origin:"https://invalid.example"}});
 check(r.status===403 && !r.headers.has("access-control-allow-origin"),"foreign origin forbidden");yes("CORS 403");
 r=await call("create-order",undefined,{method:"OPTIONS",headers:{"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"Content-Type"}});
 check(r.status===204 && r.headers.get("access-control-allow-origin")===ORIGIN,"approved CORS preflight");yes("CORS preflight 204");
 check((await call("create-order",{sku:"bad"})).status===400,"unknown SKU");yes("unknown SKU 400");
 check((await call("create-order",{sku:"kit_1flow_usd",amount:1})).status===400,"client price tampering");yes("tampered price 400");
 check((await call("webhook",'{"event":"payment.captured"}',{headers:{"Origin":"","X-Razorpay-Signature":"0".repeat(64)}})).status===401,"invalid webhook signature");yes("bad webhook 401");
 check((await call("redeem",{delivery_token:"forged"})).status===401,"invalid redemption");yes("bad token 401");
 check((await call("create-order",{sku:"kit_1flow_usd"})).status===503,"empty private Test bucket required before fixture upload");yes("missing private asset 503");
 await operator.populate();
 for(const [sku,price] of Object.entries(PRICES)){
   const order=await json(await call("create-order",{sku}),200,sku+" order");
   check(id(order.order_id,"order") && /^rzp_test_[A-Za-z0-9_]+$/.test(order.key_id) &&
     order.amount===price.amount && order.currency===price.currency,sku+" exact Test order");
   yes(sku+" order 200 / Test key / price");
   const bad={razorpay_order_id:order.order_id,razorpay_payment_id:"pay_invalid",razorpay_signature:"0".repeat(64),sku};
   check((await call("verify",bad)).status===401,sku+" bad checkout signature");yes(sku+" HMAC 401");
   const receipt=payment(await operator.authorize(order,sku),order,sku);
   let v=await json(await call("verify",receipt),202,sku+" authorization");
   check(v.status==="authorized" && v.pending===true && !v.delivery_token,sku+" authorization gate");yes(sku+" authorized 202");
   await operator.capture(order,sku);
   v=await json(await call("verify",receipt),202,sku+" capture without webhook");
   check(v.status==="capture_webhook_pending" && v.pending===true && !v.delivery_token,sku+" signed capture webhook required");yes(sku+" webhook pending 202");
   const event=await operator.webhook(order,sku);
   check(event && typeof event.body==="string" && event.body.length<=65536 && hex64(event.signature),sku+" genuine raw signed Test webhook required");
   let parsed;try{parsed=JSON.parse(event.body);}catch{throw Error("NO-GO: invalid webhook JSON");}
   const p=parsed.payload?.payment?.entity;
   check(parsed.event==="payment.captured" && p?.order_id===order.order_id && p.id===receipt.razorpay_payment_id &&
     p.amount===price.amount && p.currency===price.currency && p.status==="captured" && p.captured===true && p.amount_refunded===0,sku+" captured event matches exact Test order");
   const opts={headers:{"Origin":"","X-Razorpay-Signature":event.signature}};
   const first=await json(await call("webhook",event.body,opts),200,sku+" signed capture");
   check(first.received===true && first.duplicate===false,sku+" first capture acceptance");yes(sku+" valid webhook 200");
   const dup=await json(await call("webhook",event.body,opts),200,sku+" webhook replay");
   check(dup.duplicate===true,sku+" duplicate capture blocked");yes(sku+" webhook replay idempotent");
   v=await json(await call("verify",receipt),200,sku+" verified delivery");
   check(v.verified===true && typeof v.delivery_token==="string" && v.delivery_url===url+"/api/razorpay/redeem" && v.expires_at>Date.now(),sku+" exact token delivery route");
   const again=await json(await call("verify",receipt),200,sku+" verification replay");
   check(again.delivery_token===v.delivery_token,sku+" same token before consumption");yes(sku+" verification 200");
   const forged=v.delivery_token.slice(0,-1)+(v.delivery_token.endsWith("a")?"b":"a");
   check((await call("redeem",{delivery_token:forged})).status===401,sku+" forged token");yes(sku+" forged 401");
   const both=await Promise.all([call("redeem",{delivery_token:v.delivery_token}),call("redeem",{delivery_token:v.delivery_token})]);
   check(both.map(x=>x.status).sort().join(",")==="200,409",sku+" concurrent redemption");
   const file=both.find(x=>x.status===200);
   check(file.headers.get("content-type")==="application/zip" && /no-store/.test(file.headers.get("cache-control")??""),sku+" private attachment");
   check(createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex")===kitSha.toLowerCase(),sku+" exact fixture bytes");yes(sku+" concurrent redemption 200/409 and fixture SHA verified");
   check((await call("redeem",{delivery_token:v.delivery_token})).status===409,sku+" one-use replay");
   check((await call("verify",receipt)).status===409,sku+" no token reissue");yes(sku+" replay 409");
 }
 log("TEST ACCEPTANCE PASS: all required live Test boundary checks observed; no Live keys used.");
}
async function privateJSON(file){
 const st=await stat(file);check(st.isFile() && (st.mode&0o077)===0 && st.size<100000,"private receipt file permissions/size invalid");
 return JSON.parse(await readFile(file,"utf8"));
}
async function main(){
 const origin=testOrigin(process.env.TEST_WORKER_URL);
 check(process.env.APPROVE_TEST_E2E==="yes" && process.stdin.isTTY,"explicit Test E2E approval and interactive terminal required");
 check(hex64(process.env.TEST_KIT_SHA256),"synthetic zip SHA-256 required");
 check(process.env.TEST_EVIDENCE_DIR,"private receipt directory required");
 const dir=resolve(process.env.TEST_EVIDENCE_DIR);
 await mkdir(dir,{recursive:true,mode:0o700});
 check(((await stat(dir)).mode&0o077)===0,"evidence directory must be private (0700)");
 const rl=createInterface({input:process.stdin,output:process.stdout});
 const confirm=async msg=>check((await rl.question(msg+" Type yes: ")).trim()==="yes","operator cancelled");
 try{
  await runAcceptance({origin,call:makeCall(origin),kitSha:process.env.TEST_KIT_SHA256,operator:{
   populate:()=>confirm("Upload only the approved synthetic ZIP to the fixed key in the private Test bucket; verify public access disabled."),
   authorize:async(order,sku)=>{
    const f=resolve(dir,sku+"-order.json");
    await writeFile(f,JSON.stringify({...order,sku}),{flag:"wx",mode:0o600});
    await confirm("Complete the exact order in a Razorpay Test modal (manual capture, webhook delivery held). Save callback as "+sku+"-callback.json in the private evidence directory. Use second terminal: node scripts/test-modal.mjs "+JSON.stringify(f));
    return privateJSON(resolve(dir,sku+"-callback.json"));
   },
   capture:()=>confirm("Capture this TEST payment in the approved Test environment, holding webhook delivery; do not change Live settings."),
   webhook:async(order,sku)=>{
    await confirm("Obtain authentic raw signed capture webhook for this Test order via approved Test event capture. Save {body,signature} as "+sku+"-webhook.json. Never fabricate or enter webhook secret.");
    return privateJSON(resolve(dir,sku+"-webhook.json"));
   }
  }});
 }finally{rl.close();}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e instanceof Error ? e.message:"NO-GO");process.exitCode=1;});
