import { CHECKOUT_API_ORIGIN } from "./checkout-config.mjs";
const PRICE = Object.freeze({
  kit_1flow_usd: {amount:4900,currency:"USD"},
  kit_1flow_inr: {amount:420000,currency:"INR"}
});

function apiOrigin(value) {
  try {
    const url = new URL(value);
    if (url.origin !== value || url.username || url.password) return null;
    if (url.protocol === "https:" && url.hostname.endsWith(".workers.dev")) return url.origin;
    if (url.protocol === "http:" && ["localhost","127.0.0.1"].includes(url.hostname) &&
      ["localhost","127.0.0.1"].includes(globalThis.location?.hostname)) return url.origin;
  } catch {}
  return null;
}
export async function post(fetcher, origin, route, body) {
  const res = await fetcher(origin + "/api/razorpay/" + route, {
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
    credentials:"omit",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)
  });
  if (!res.ok) throw Error("checkout_error");
  return res.json();
}
export function connectCheckout({document,fetcher,openModal,download,api=CHECKOUT_API_ORIGIN}) {
  const select = document.getElementById("kitCurrency"), button = document.getElementById("kitBuy");
  const status = document.getElementById("kitStatus"), retry = document.getElementById("kitVerifyAgain");
  const origin = apiOrigin(api);
  let busy = false, receipt = null, succeeded = false;
  function message(text) {status.textContent = text;}
  function state() {button.disabled = !origin || busy || !!receipt || succeeded; select.disabled = busy || !!receipt || succeeded;}
  if (!origin) message("Checkout is not yet enabled. No payment has been taken.");
  state();
  async function verifyReceipt() {
    if (!receipt || succeeded) return;
    busy = true; retry.hidden = true; state(); message("Confirming your payment…");
    try {
      const result = await post(fetcher,origin,"verify",receipt);
      if (result.verified === true && result.delivery_url === origin+"/api/razorpay/redeem" && typeof result.delivery_token === "string") {
        const delivered = await fetcher(result.delivery_url,{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({delivery_token:result.delivery_token}),credentials:"omit",redirect:"error",cache:"no-store",
          signal:AbortSignal.timeout(30000)});
        if (!delivered.ok || delivered.headers.get("content-type") !== "application/zip") throw Error("delivery_not_confirmed");
        const blob = await delivered.blob();
        await download(blob);
        succeeded = true; message("Payment captured. Your kit download is ready.");
      } else if (result.pending === true && ["authorized","capture_webhook_pending"].includes(result.status)) {
        message("Payment confirmation is pending. Do not pay again. Check status below.");
        retry.hidden = false;
      } else throw Error("unexpected_response");
    } catch {
      message("We couldn't confirm delivery yet. Do not pay again. Check status or contact Areeb with your payment ID.");
      retry.hidden = false;
    } finally {busy = false; state();}
  }
  retry.onclick = () => {if (!busy && receipt) return verifyReceipt();};
  button.onclick = async () => {
    if (!origin || busy || receipt || succeeded) return;
    const sku = select.value;
    if (!Object.hasOwn(PRICE,sku)) {message("Choose a currency.");return;}
    busy = true; state(); message("Creating your secure order…");
    try {
      const order = await post(fetcher,origin,"create-order",{sku});
      const p = PRICE[sku];
      if (order.amount !== p.amount || order.currency !== p.currency ||
          typeof order.key_id !== "string" || !/^rzp_(test|live)_\w+$/.test(order.key_id) ||
          !/^order_[A-Za-z0-9]+$/.test(order.order_id)) throw Error("unexpected_order");
      let callback = false;
      await openModal({
        key:order.key_id,order_id:order.order_id,amount:order.amount,currency:order.currency,
        name:"Areeb Goes First",description:"1-Flow Verification Kit",
        handler: async (data) => {
          if (callback || succeeded) return;
          callback = true;
          if (data.razorpay_order_id !== order.order_id) {
            message("Payment order mismatch. Do not pay again; contact support."); return;
          }
          receipt = {razorpay_order_id:order.order_id,razorpay_payment_id:data.razorpay_payment_id,razorpay_signature:data.razorpay_signature,sku};
          await verifyReceipt();
        },
        modal:{ondismiss:()=>{if (!callback && !receipt) {busy = false; state(); message("Checkout closed. If money was deducted, contact Areeb before trying again.");}}}
      });
    } catch {busy = false; state();message("Checkout could not open. If you already paid, contact Areeb before trying again.");}
  };
  return {verifyReceipt};
}
if (typeof document !== "undefined") {
  connectCheckout({document,fetcher:globalThis.fetch.bind(globalThis),
    openModal: options => {if (typeof globalThis.Razorpay !== "function") throw Error("checkout_unavailable");
      const r = new globalThis.Razorpay(options);
      r.on("payment.failed",()=> {document.getElementById("kitStatus").textContent="Payment failed. If you were charged, contact Areeb before trying again.";});
      r.open();
    },
    download:blob=>{
      const href = URL.createObjectURL(blob), a=document.createElement("a");
      a.href=href; a.download="agf-1flow-verification-kit.zip"; a.rel="noopener noreferrer";
      document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(href),60000);
    }});
}
