import {test} from "node:test";
import assert from "node:assert/strict";
import {connectCheckout} from "../../false-done-check/checkout.mjs";
const API = "https://agf-test.example.workers.dev";
const DELIVERY = API+"/api/razorpay/redeem";
const TOKEN = "fixture-token";
function setup({api=API,sku="kit_1flow_usd",verify={verified:true,delivery_url:DELIVERY,delivery_token:TOKEN},create=null}={}){
  const elements=Object.fromEntries(["kitCurrency","kitBuy","kitStatus","kitVerifyAgain"].map(x=>[x,{}]));
  elements.kitCurrency.value=sku;
  const calls=[], nav=[];let options, next=verify;
  connectCheckout({document:{getElementById:id=>elements[id]},api,
    fetcher:async(url,req)=>{calls.push([url,JSON.parse(req.body)]);assert.equal(req.credentials,"omit");assert.equal(req.redirect,"error");
      if(url.endsWith("/create-order"))return Response.json(create??{key_id:"rzp_test_demo",order_id:"order_test",amount:sku.endsWith("inr")?420000:4900,currency:sku.endsWith("inr")?"INR":"USD"});
      if(url.endsWith("/redeem"))return new Response(new Uint8Array([1,2,3]),{headers:{"content-type":"application/zip"}});
      return Response.json(next);},openModal:async value=>{options=value;},download:async blob=>nav.push([...new Uint8Array(await blob.arrayBuffer())])});
  return {elements,calls,nav,modal:()=>options,setVerify:v=>{next=v;}};
}
const callback={razorpay_order_id:"order_test",razorpay_payment_id:"pay_test",razorpay_signature:"synthetic"};
test("disabled until actual Worker origin configured",async()=>{const s=setup({api:""});assert.equal(s.elements.kitBuy.disabled,true);await s.elements.kitBuy.onclick();assert.equal(s.calls.length,0);});
test("arbitrary origin forbidden",async()=>{const s=setup({api:"https://evil.example"});assert.equal(s.elements.kitBuy.disabled,true);});
for(const sku of ["kit_1flow_usd","kit_1flow_inr"])test("modal and capture success "+sku,async()=>{
  const s=setup({sku});await s.elements.kitBuy.onclick();
  assert.deepEqual(s.calls[0],[API+"/api/razorpay/create-order",{sku}]);assert.equal(s.modal().amount,sku.endsWith("inr")?420000:4900);
  assert.equal(s.modal().currency,sku.endsWith("inr")?"INR":"USD");
  await s.modal().handler(callback);assert.deepEqual(s.calls[1],[API+"/api/razorpay/verify",{...callback,sku}]);assert.deepEqual(s.nav,[[1,2,3]]);
});
test("malformed server pricing does not open modal",async()=>{const s=setup({create:{key_id:"rzp_test_demo",order_id:"order_test",amount:1,currency:"USD"}});await s.elements.kitBuy.onclick();assert.equal(s.modal(),undefined);});
test("authorization pending does not deliver or create new order",async()=>{const s=setup({verify:{verified:false,status:"authorized",pending:true}});await s.elements.kitBuy.onclick();await s.modal().handler(callback);assert.equal(s.nav.length,0);assert.equal(s.elements.kitBuy.disabled,true);assert.equal(s.elements.kitVerifyAgain.hidden,false);
  await s.elements.kitBuy.onclick();assert.equal(s.calls.length,2);s.setVerify({verified:true,delivery_url:DELIVERY,delivery_token:TOKEN});await s.elements.kitVerifyAgain.onclick();assert.deepEqual(s.nav,[[1,2,3]]);});
test("untrusted delivery redirect rejected",async()=>{const s=setup({verify:{verified:true,delivery_url:"https://evil.example/"}});await s.elements.kitBuy.onclick();await s.modal().handler(callback);assert.equal(s.nav.length,0);assert.equal(s.elements.kitBuy.disabled,true);});
test("duplicate callback doesn't reverify",async()=>{const s=setup();await s.elements.kitBuy.onclick();await s.modal().handler(callback);await s.modal().handler(callback);assert.equal(s.calls.length,3);assert.equal(s.nav.length,1);});
test("mismatched callback order stops verification",async()=>{const s=setup();await s.elements.kitBuy.onclick();await s.modal().handler({...callback,razorpay_order_id:"order_wrong"});assert.equal(s.calls.length,1);assert.equal(s.nav.length,0);});
