import "dotenv/config";
import fs from "node:fs";
import { ClobClient } from "@polymarket/clob-client";
import { Wallet } from "@ethersproject/wallet";

type CredsFile = {
  apiKey?: string;
  key?: string;
  secret?: string;
  passphrase?: string;
};

function loadCreds(): { apiKey: string; secret: string; passphrase: string } {
  const raw: CredsFile = JSON.parse(fs.readFileSync(".credentials.json", "utf8"));
  const apiKey = raw.apiKey ?? raw.key;
  const secret = raw.secret;
  const passphrase = raw.passphrase;

  if (!apiKey || !secret || !passphrase) {
    throw new Error("Campos inválidos en .credentials.json (apiKey/key, secret, passphrase)");
  }
  return { apiKey, secret, passphrase };
}

function fmtTs(ts?: number | string) {
  if (!ts) return "";
  const n = typeof ts === "string" ? Number(ts) : ts;
  if (!Number.isFinite(n)) return String(ts);
  // docs: unix timestamp (segundos) en notifications :contentReference[oaicite:1]{index=1}
  const ms = n < 2_000_000_000 ? n * 1000 : n;
  return new Date(ms).toISOString();
}

async function main() {
  const host = process.env.CLOB_HOST ?? "https://clob.polymarket.com";
  const chainId = Number(process.env.CLOB_CHAIN_ID ?? "137");
  const signatureType = Number(process.env.SIGNATURE_TYPE ?? "0");

  const pk = process.env.PRIVATE_KEY;
  if (!pk) throw new Error("Falta PRIVATE_KEY en .env");

  const signer = new Wallet(pk);

  const { apiKey, secret, passphrase } = loadCreds();

  // ✅ “compat”: apiKey + key por si tu versión usa uno u otro
  const creds = { apiKey, key: apiKey, secret, passphrase } as any;

  const client = new ClobClient(host, chainId, signer, creds, signatureType as any);

  const tokenIdFilter = process.argv[2]; // opcional: filtrar por tokenId

  console.log("Wallet:", await signer.getAddress());
  if (tokenIdFilter) console.log("Filtro tokenId:", tokenIdFilter);
  console.log("");

  // =========================
  // 1) OPEN ORDERS (vivas)
  // =========================
  // getOpenOrders: devuelve array de OpenOrder :contentReference[oaicite:2]{index=2}
  const openOrders = await client.getOpenOrders(
    tokenIdFilter ? ({ asset_id: tokenIdFilter } as any) : undefined,
    true // solo primera página; pon false si quieres paginar
  );

  console.log("=== OPEN ORDERS (LIVE) ===");
  if (!openOrders?.length) {
    console.log("(ninguna)");
  } else {
    for (const o of openOrders) {
      console.log(
        [
          `id=${o.id}`,
          `status=${o.status}`,
          `side=${o.side}`,
          `price=${o.price}`,
          `orig=${o.original_size}`,
          `matched=${o.size_matched}`,
          `asset_id=${o.asset_id}`,
          `market=${o.market}`,
          `created=${fmtTs(o.created_at)}`,
        ].join(" | ")
      );
    }
  }
  console.log("");

  // =========================
  // 2) FILLED (TRADES)
  // =========================
  // getTrades: “trade history (filled orders)” :contentReference[oaicite:3]{index=3}
  const trades = await client.getTrades(
    tokenIdFilter ? ({ asset_id: tokenIdFilter } as any) : undefined,
    true
  );

  console.log("=== FILLS (TRADES) ===");
  if (!trades?.length) {
    console.log("(ninguno)");
  } else {
    // los trades traen taker_order_id y maker_orders[] con order_id :contentReference[oaicite:4]{index=4}
    for (const t of trades) {
      const makerOrderIds =
        t.maker_orders?.map((m: any) => `${m.order_id}(${m.matched_amount}@${m.price})`).join(", ") ?? "";
      console.log(
        [
          `trade_id=${t.id}`,
          `status=${t.status}`,
          `side=${t.side}`,
          `price=${t.price}`,
          `size=${t.size}`,
          `asset_id=${t.asset_id}`,
          `market=${t.market}`,
          `trader_side=${t.trader_side}`,
          `match_time=${t.match_time}`,
          `taker_order_id=${t.taker_order_id}`,
          makerOrderIds ? `maker_orders=${makerOrderIds}` : "",
          t.transaction_hash ? `tx=${t.transaction_hash}` : "",
        ]
          .filter(Boolean)
          .join(" | ")
      );
    }
  }
  console.log("");

  // =========================
  // 3) CANCELED (NOTIFICATIONS)
  // =========================
  // getNotifications incluye cancel y fill; se auto-borran en 48h :contentReference[oaicite:5]{index=5}
  const notifs = await client.getNotifications();

  const cancels = (notifs || []).filter((n: any) => n.type === 1); // Order Cancellation :contentReference[oaicite:6]{index=6}
  const fillsNotifs = (notifs || []).filter((n: any) => n.type === 2); // Order Fill :contentReference[oaicite:7]{index=7}

  console.log("=== CANCELED (NOTIFICATIONS, last ~48h) ===");
  if (!cancels.length) {
    console.log("(ninguna)");
  } else {
    for (const n of cancels) {
      // payload es "any" según docs :contentReference[oaicite:8]{index=8}
      const p = n.payload ?? {};
      const oid = p.orderID ?? p.order_id ?? p.id ?? "";
      const asset = p.asset_id ?? "";
      if (tokenIdFilter && asset && asset !== tokenIdFilter) continue;
      console.log(
        [
          `notif_id=${n.id}`,
          `ts=${fmtTs(n.timestamp)}`,
          oid ? `order=${oid}` : "",
          asset ? `asset_id=${asset}` : "",
          p.market ? `market=${p.market}` : "",
          p.reason ? `reason=${p.reason}` : "",
          `payload=${JSON.stringify(p)}`,
        ]
          .filter(Boolean)
          .join(" | ")
      );
    }
  }
  console.log("");

  console.log("=== FILLS (NOTIFICATIONS, last ~48h) ===");
  if (!fillsNotifs.length) {
    console.log("(ninguna)");
  } else {
    for (const n of fillsNotifs) {
      const p = n.payload ?? {};
      const asset = p.asset_id ?? "";
      if (tokenIdFilter && asset && asset !== tokenIdFilter) continue;
      console.log(
        [
          `notif_id=${n.id}`,
          `ts=${fmtTs(n.timestamp)}`,
          p.orderID ? `order=${p.orderID}` : (p.order_id ? `order=${p.order_id}` : ""),
          asset ? `asset_id=${asset}` : "",
          p.market ? `market=${p.market}` : "",
          `payload=${JSON.stringify(p)}`,
        ]
          .filter(Boolean)
          .join(" | ")
      );
    }
  }
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
