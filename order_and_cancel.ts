import "dotenv/config";
import fs from "node:fs";
/*fs es el módulo de Node.js para manejar el sistema de archivos (leer/escribir archivos)
se utiliza para leer las credenciales desde .credentials.json
en el approve_usdc.ts no se utilizaba fs porque no leía archivos tipo json externos
*/
import { ClobClient, Side, OrderType } from "@polymarket/clob-client";
/*
Aquí se importan ClobClient, Side y OrderType desde la librería @polymarket/clob-client.
- ClobClient: Cliente para interactuar con el CLOB de Polymarket.
- Side: Enum para especificar el lado de la orden (BUY/SELL).
- OrderType: Enum para especificar el tipo de orden (GTC, IOC, etc.).

ClobClient es la clase principal y se compone de varios métodos para crear órdenes, cancelar órdenes, obtener balances, etc.,
Entre estos métodos se encuentran:
- createAndPostOrder(): Crea y envía una orden al CLOB.
- cancelOrders(): Cancela órdenes existentes en el CLOB.
- getOpenOrders(): Obtiene las órdenes abiertas del usuario.
- getBalanceAllowance(): Obtiene el balance y las asignaciones de tokens del usuario.
- getOrderStatus(): Obtiene el estado de una orden específica.
- getMarketInfo(): Obtiene información del mercado para un token específico.
- placeMarketOrder(): Coloca una orden de mercado.

El cloblient es el equivalente al contract de ethers.js pero para interactuar con el CLOB de Polymarket.
*/
import { Wallet } from "@ethersproject/wallet";
/*
Importa la clase Wallet desde la librería @ethersproject/wallet para poder crear y gestionar billeteras (wallets) de Ethereum/Polygon.
@ethersproject Es una colección de librerías creadas por ethers.js para interactuar con Ethereum (y chains compatibles como Polygon).
Wallet es una clase que representa una billetera blockchain. Te permite:

✅ Almacenar tu clave privada
✅ Firmar transacciones
✅ Obtener tu dirección pública
✅ Enviar transacciones a la blockchain

Al crear el objeto Wallet, podemos:
// 1️⃣ Obtener tu dirección: 
const owner = await wallet.getAddress();
// → "0x9876fedc..."

// 2️⃣ Firmar transacciones:
const tx = await usdc.approve(exchangeSpender, desired, {... });
// ↑ wallet firma esto automáticamente porque el contrato usa "wallet" como signer

Es decir, al crear el objeto const wallet = new Wallet(pk, provider) [Este wallet PUEDE firmar transacciones]
y al crear el contrato const usdc = new Contract(usdcAddress, ERC20_ABI, wallet) e incluir la wallet, estamos diciendo que el signer es la wallet

// 3️⃣ Consultar balance:
const balance = await wallet. getBalance();

El objeto wallet de ethers incluye vairos métodos, como getAddress(), signTransaction(), sendTransaction(), getBalance(), etc.

*/
async function getGammaMarketMetaByTokenId(tokenId: string) {
  // Gamma soporta filtrar por clob_token_ids :contentReference[oaicite:1]{index=1}
  const url = new URL("https://gamma-api.polymarket.com/markets");
  //creamos un objeto URL para consultar la API de Gamma
  //URL es una clase nativa de JavaScript para manejar URLs
  url.searchParams.set("clob_token_ids", tokenId);
  /*
  Aquí se agrega un query parameter a la URL para filtrar por el tokenId específico.
  searchParams es una propiedad de la clase URL que permite manipular los parámetros de consulta (query parameters) de la URL.
  set() agrega o actualiza un parámetro de consulta con el nombre "clob_token_ids" y el valor tokenId.
  de esta forma, la url final será:
  https://gamma-api.polymarket.com/markets?clob_token_ids=<TOKEN_ID>
  */
  const res = await fetch(url.toString());
  /*
  Aquí se realiza una solicitud HTTP GET a la URL construida utilizando fetch.
  fetch es una función nativa de JavaScript para hacer solicitudes HTTP.
  url.toString() convierte el objeto URL a una cadena de texto (string) con la URL completa.
  La respuesta de la solicitud se almacena en la variable res.

  La respuesta es un objeto del tipo response algo así:
  // Response {
  //   ok:   true,
  //   status:  200,
  //   statusText: "OK",
  //   headers: Headers {... },
  //   body: ReadableStream,
  //   url: "https://gamma-api.polymarket.com/markets? clob_token_ids=.. .",
  //   // ... más propiedades
  // }

  */
  if (!res.ok) throw new Error(`Gamma error ${res.status}: ${await res.text()}`);
  //si la respuesta no es ok (status code 200-299), lanza un error con el status code y el texto de la respuesta
  const data = await res.json();
  // Convierte la respuesta a JSON y la almacena en data
  //  Los campos de data son algo así:conditionId, clobTokenId, description, endTime, feeRate, minOrderSize, negRisk, outcomes, question, resolution, startTime, tickSize, type, etc.
  


  // Gamma a veces devuelve array; a veces objeto. Normalizamos:
  const market = Array.isArray(data) ? data[0] : (data?.data?.[0] ?? data?.[0] ?? data);
  if (!market) throw new Error(`No encuentro market en Gamma para tokenId=${tokenId}`);

  // tickSize y negRisk suelen venir en el objeto market (según doc/ejemplos) :contentReference[oaicite:2]{index=2}
  
  //console.log("🔍 Market object from Gamma:", JSON.stringify(market, null, 2));

  return {
    tickSize: String(market.orderPriceMinTickSize ),
    negRisk: Boolean(market.negRisk),
    minSize: Number(market.orderMinSize),
  };

  /*
  Este return es lo que devuelve la función, que es un objeto (porque está entre corchetes), con esas tres clave-valor.
  */
}

async function main() {
  const HOST = process.env.CLOB_HOST ?? "https://clob.polymarket.com";
  const CHAIN_ID = Number(process.env.CLOB_CHAIN_ID ?? "137");
  const SIGNATURE_TYPE = 0; // EOA

  const TOKEN_ID = process.argv[2];
  if (!TOKEN_ID) {
    throw new Error("Uso: npx ts-node src/order_and_cancel.ts <TOKEN_ID> [PRICE] [SIZE]");
  }

  const PRICE = Number(process.argv[3] ?? "0.10");
  const SIZE = Number(process.argv[4] ?? "5"); // 👈 mínimo 5 (tu error)

  const pk = process.env.PRIVATE_KEY;
  if (!pk) throw new Error("Falta PRIVATE_KEY en .env");
  const signer = new Wallet(pk);
  const FUNDER_ADDRESS = await signer.getAddress();

  const raw = JSON.parse(fs.readFileSync(".credentials.json", "utf8"));
  const apiKey = raw.apiKey ?? raw.key;
  const secret = raw.secret;
  const passphrase = raw.passphrase;
  if (!apiKey || !secret || !passphrase) {
    throw new Error("Campos inválidos en .credentials.json (apiKey/key, secret, passphrase)");
  }
  const creds = { apiKey, key: apiKey, secret, passphrase } as any;

  const client = new ClobClient(
    HOST,
    CHAIN_ID,
    signer as any,
    creds,
    SIGNATURE_TYPE as any,
    FUNDER_ADDRESS
  );

  console.log("Wallet:", FUNDER_ADDRESS);
  console.log("TokenID:", TOKEN_ID);

  // ✅ Metadata desde Gamma (no /markets/{tokenId} del CLOB)
  const meta = await getGammaMarketMetaByTokenId(TOKEN_ID);
  console.log("Meta:", meta);

  if (SIZE < meta.minSize) {
    throw new Error(`SIZE (${SIZE}) < mínimo (${meta.minSize}). Sube SIZE a ${meta.minSize}+`);
  }

  console.log(`Placing order: BUY ${SIZE} @ ${PRICE}`);

  const resp: any = await (client as any).createAndPostOrder(
    { tokenID: TOKEN_ID, price: PRICE, side: Side.BUY, size: SIZE },
    { tickSize: meta.tickSize, negRisk: meta.negRisk },
    OrderType.GTC
  );

  console.log("Order response:", resp);

  const orderID = resp?.orderID ?? resp?.orderId ?? resp?.id;
  if (!orderID) {
    throw new Error("No hay orderID: la orden no se colocó (mira Order response).");
  }

  console.log("🧹 Cancelling order:", orderID);
    const cancelResp = await (client as any).cancelOrders([orderID]);
    console.log("Cancel response:", cancelResp);
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
