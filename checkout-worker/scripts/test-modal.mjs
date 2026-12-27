import {createServer} from "node:http";
import {randomBytes} from "node:crypto";
import {readFile,writeFile,stat} from "node:fs/promises";
import {dirname,resolve} from "node:path";
import {pathToFileURL} from "node:url";
const PRICE={kit_1flow_usd:{amount:4900,currency:"USD"},kit_1flow_inr:{amount:420000,currency:"INR"}};
export function validateOrder(data){
 const p=PRICE[data?.sku];
 if(!p||!/^order_[A-Za-z0-9]{1,80}$/.test(data.order_id??"")||!/^rzp_test_[A-Za-z0-9_]+$/.test(data.key_id??"")||
    data.amount!==p.amount||data.currency!==p.currency) throw Error("NO-GO: exact Test order required");
 return {key:data.key_id,order_id:data.order_id,amount:p.amount,currency:p.currency,name:"AGF Test checkout only",description:"Synthetic private delivery acceptance"};
}
export function validateCallback(data,order){
 if(data?.razorpay_order_id!==order.order_id||!/^pay_[A-Za-z0-9]{1,80}$/.test(data.razorpay_payment_id??"")||!(/^[a-fA-F0-9]{64}$/.test(data.razorpay_signature??"")))throw Error("NO-GO: invalid Test callback");
 return {razorpay_order_id:data.razorpay_order_id,razorpay_payment_id:data.razorpay_payment_id,razorpay_signature:data.razorpay_signature};
}
async function main(){
 const file=resolve(process.argv[2]??"");const st=await stat(file);
 if(!st.isFile()||(st.mode&0o077)!==0||st.size>4096)throw Error("NO-GO: private order file required");
 const data=JSON.parse(await readFile(file,"utf8")),order=validateOrder(data);
 const callback=resolve(dirname(file),data.sku+"-callback.json"),ticket=randomBytes(24).toString("hex");
 let used=false,host,timeout;
 const server=createServer(async(req,res)=>{
  try{
   if(req.headers.host!==host){res.writeHead(403).end();return;}
   if(req.method==="GET"&&req.url==="/"){
    // Key is public Test key ID; all receipt values remain on loopback.
    const opts=JSON.stringify(order).replaceAll("<","\\u003c");
    res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer"});
    res.end(`<!doctype html><html><meta charset="utf-8"><title>AGF Test checkout</title><h1>Test Mode only</h1><p>Use provider-approved Test credentials. Never enter a real card.</p><button id="open">Open Test checkout</button><p id="status" role="status"></p><script src="https://checkout.razorpay.com/v1/checkout.js"></script><script>const opts=${opts};document.getElementById("open").onclick=()=>{if(!opts.key.startsWith("rzp_test_"))return;new Razorpay({...opts,handler:async r=>{document.getElementById("open").disabled=true;const x=await fetch("/callback",{method:"POST",headers:{"Content-Type":"application/json","X-Local-Ticket":"${ticket}"},body:JSON.stringify(r)});document.getElementById("status").textContent=x.ok?"Test callback stored locally. Return to terminal.":"Callback failed; do not pay again."}}).open()};</script></html>`);return;
   }
   if(req.method!=="POST"||req.url!=="/callback"||req.headers.origin!=="http://"+host||req.headers["x-local-ticket"]!==ticket||used){res.writeHead(403).end();return;}
   let size=0;const parts=[];for await(const chunk of req){size+=chunk.length;if(size>4096){res.writeHead(413).end();return;}parts.push(chunk);}
   const value=validateCallback(JSON.parse(Buffer.concat(parts).toString("utf8")),order);
   used=true;await writeFile(callback,JSON.stringify(value),{flag:"wx",mode:0o600});
   res.writeHead(200,{"Cache-Control":"no-store"}).end("Stored Test callback");
   clearTimeout(timeout);server.close();console.log("Test callback stored in private file. Return to acceptance terminal.");
  }catch{res.writeHead(400).end("Callback not accepted; do not pay again.");}
 });
 await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
 host="127.0.0.1:"+server.address().port;
 console.log("Open http://"+host+"/ in your local browser; Test Mode only.");
 timeout=setTimeout(()=>{server.close();console.error("NO-GO: Test callback timed out");process.exitCode=1;},15*60*1000);
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
