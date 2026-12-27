import {test} from 'node:test';
import assert from 'node:assert/strict';
import {issueToken,verifyToken} from '../src/delivery.mjs';
const SECRET='synthetic-token-secret-32-bytes-long-only-for-tests';
const claim={order_id:'order_test',payment_id:'pay_test',nonce:'d'.repeat(32),expires_at:1700000300000,mode:'test'};
test('signed token round-trips and rejects forged token',async()=>{
 const t=await issueToken(SECRET,claim); assert.deepEqual(await verifyToken(SECRET,t,1700000000000,'test'),claim);
 assert.equal(await verifyToken(SECRET,t.slice(0,-1)+(t.endsWith('a')?'b':'a'),1700000000000,'test'),null);
 assert.equal(await verifyToken(SECRET+'x',t,1700000000000,'test'),null);
});
test('expiry, malformed and cross-mode reject',async()=>{
 const t=await issueToken(SECRET,claim); assert.equal(await verifyToken(SECRET,t,claim.expires_at,'test'),null);
 assert.equal(await verifyToken(SECRET,t,1700000000000,'live'),null);
 for(const bad of [null,'','x.y','x'.repeat(4096)])assert.equal(await verifyToken(SECRET,bad,1700000000000,'test'),null);
});
