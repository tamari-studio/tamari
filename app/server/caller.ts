// The env names the hosted RPC route sets for the verified member behind a call (rpc.ts).
// Space code reads them through @tamari/caller (packages/caller, mapped by
// app/build/plugins.ts like @tamari/store; `@miso/*` maps there too). The old MISO_ names are set
// next to them (rpc.ts) for space code that reads those. The names are a contract between the two repos:
// caller.test.ts checks them against the spaces checkout whenever it has the package.
export const CALLER_EMAIL_ENV = 'TAMARI_CALLER_EMAIL'
export const CALLER_ID_ENV = 'TAMARI_CALLER_ID'
