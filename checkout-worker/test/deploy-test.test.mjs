import {test} from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {testOrigin,runAcceptance,makeCall} from "../scripts/smoke-test.mjs";
import {validateOrder,validateCallback} from "../scripts/test-modal.mjs";
const site="https://agf-razorpay-checkout-test.example.workers.dev";
test("only exact dedicated HTTPS Test origin accepted",()=>{
 assert.equal(testOrigin(site),site);
 for(const bad of ["https://agf-razorpay-checkout-live.example.workers.dev","https://agf-razorpay-checkout-test.example.workers.dev.evil.org",site+"/",site+":444","http://agf-razorpay-checkout-test.example.workers.dev","https://user@agf-razorpay-checkout-test.example.workers.dev"])
  assert.throws(()=>testOrigin(bad));
});
test("no unauthorized deployment even in presence of a Test URL",()=>{
 const out=spawnSync("bash",["deploy-test.sh","--deploy-test"],{env:{...process.env,APPROVE_TEST_DEPLOYMENT:"no",APPROVE_TEST_E2E:"no",TEST_WORKER_URL:site},encoding:"utf8"});
 assert.equal(out.status,3);assert.match(out.stderr,/owner-approved Test deployment/);
});
test("invalid CLI mode refuses execution",()=>{const out=spawnSync("bash",["deploy-test.sh","--live"],{encoding:"utf8"});assert.equal(out.status,2);assert.match(out.stderr,/Invalid mode/);});
test("first HTTP gate failure stops execution and never asks operator",async()=>{
 let calls=0,steps=0;
 await assert.rejects(runAcceptance({origin:site,kitSha:"a".repeat(64),call:async()=>{calls++;return Response.json({}, {status:200})},operator:{populate:()=>{steps++;}},log:()=>{}}),/foreign origin forbidden/);
 assert.equal(calls,1);assert.equal(steps,0);
});
test("malformed fixture digest fails before any network",async()=>{
 await assert.rejects(runAcceptance({origin:site,kitSha:"not-a-hash",call:()=>{throw Error("network called")},operator:{},log:()=>{}}),/kit SHA-256/);
});
test("call enforces exact Test URL, no redirect, omits browser origin for webhook",async()=>{
 let seen;const c=makeCall(site,async(url,opts)=>{seen={url,opts};return new Response(null,{status:204});});
 await c("webhook","raw",{headers:{Origin:"","X-Razorpay-Signature":"0".repeat(64)}});
 assert.equal(seen.url,site+"/api/razorpay/webhook");assert.equal(seen.opts.redirect,"error");assert.equal(Object.hasOwn(seen.opts.headers,"Origin"),false);assert.equal(seen.opts.body,"raw");
});
const order={sku:"kit_1flow_inr",key_id:"rzp_test_fixture",order_id:"order_fixture",amount:420000,currency:"INR"};
test("test modal never opens with Live key or mismatched price",()=>{
 assert.equal(validateOrder(order).key,"rzp_test_fixture");
 assert.throws(()=>validateOrder({...order,key_id:"rzp_live_bad"}));assert.throws(()=>validateOrder({...order,amount:1}));
});
test("callback matcher binds Test order and strips other data",()=>{
 const c={razorpay_order_id:order.order_id,razorpay_payment_id:"pay_fixture",razorpay_signature:"a".repeat(64)};
 assert.deepEqual(validateCallback({...c,extra:"unneeded"},order),c);
 assert.throws(()=>validateCallback({...c,razorpay_order_id:"order_wrong"},order));assert.throws(()=>validateCallback({...c,razorpay_signature:"x"},order));
});
