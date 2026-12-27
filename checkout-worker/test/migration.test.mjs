import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile,readdir} from "node:fs/promises";
const root=new URL("../../",import.meta.url);
const legacy="kit-1flow-v1-9x7k2p";
const read=p=>readFile(new URL(p,root),"utf8");
test("legacy public kit route becomes support-only tombstone, not paid content",async()=>{
 const page=await read(legacy+"/index.html");
 assert.match(page,/<meta name="robots" content="noindex, nofollow">/);
 assert.ok(page.includes('<main data-kit-retired="true">'),"legacy kit does not contain the retirement marker");
 assert.match(page,/Already purchased/);assert.match(page,/do not pay again/i);
 assert.match(page,/href="\.\.\/false-done-check\/#kitCheckout"/);
 assert.ok(page.length<1800);assert.doesNotMatch(page,/<script|<iframe|<pre|<code|<object|<embed|<form|download=|rzp\.io/i);
 assert.equal((await readdir(new URL(legacy+"/",root))).length,1);
});
test("public entry points no longer expose legacy kit or static payment pages",async()=>{
 for(const p of ["index.html","false-done-check/index.html","false-done-check/checkout.mjs","false-done-check/checkout-config.mjs","articles/72-product-launch-contacts/index.html","sitemap.xml","llms.txt","llms-full.txt"]){
  assert.doesNotMatch(await read(p),/kit-1flow-v1-9x7k2p|rzp\.io\/rzp\/1-flow-verification-kit/i,p);
 }
 const js=await read("false-done-check/checkout.mjs");
 assert.match(js,/delivery_url === origin\+"\/api\/razorpay\/redeem"/);
 assert.match(js,/delivery_token:result\.delivery_token/);assert.match(js,/method:"POST"/);
 assert.doesNotMatch(js,/location\.assign/);
});
