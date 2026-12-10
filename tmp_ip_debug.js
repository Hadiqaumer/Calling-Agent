const { isIpAllowed, getClientIp } = require("./server/utils/security");

console.log("ALLOWED_IPS env:", JSON.stringify(process.env.ALLOWED_IPS));
console.log("remote-like ip:", "::ffff:127.0.0.1");

isIpAllowed("::ffff:127.0.0.1")
  .then(result => { console.log("allowed result:", result); process.exit(0); })
  .catch(error => { console.error("IP CHECK ERROR:", error); process.exit(1); });
