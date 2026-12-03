import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';

export const NETWORK = 'pqchain-local-v1';
export const COIN = 100_000_000;
export const MAX_MONEY = 21_000_000 * COIN;
export const MATURITY = 100;
export const HALVING = 210_000;
export const MAX_TRANSFERS = 32;
const MAX_ENTRIES = 16;
const MAX_BLOCK_BYTES = 512 * 1024;
const WORK_PREFIX = '00'; // Deliberately easy: this is a single-machine demo.
const encode = value => Buffer.from(JSON.stringify(value));
const sha = bytes => createHash('sha256').update(bytes).digest();
const workHash = bytes => sha(sha(bytes)).toString('hex');
const digest = value => workHash(encode(value));
const hex = (v, n) => typeof v === 'string' && v.length === n * 2 && !/[^0-9a-f]/.test(v);
const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max && !Object.is(v, -0);
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const requireRule = (ok, message) => { if (!ok) throw new Error(message); };
const safeAdd = (a, b) => {
  requireRule(integer(a + b, 0, MAX_MONEY), 'Amount exceeds money range');
  return a + b;
};

export const GENESIS = digest([NETWORK, 'empty-genesis']);

export function addressFor(publicKey) {
  const payload = sha(publicKey).toString('hex');
  return `pql1${payload}${digest([NETWORK, 'address', payload]).slice(0, 8)}`;
}

export function isAddress(address) {
  if (typeof address !== 'string' || !address.startsWith('pql1') || !hex(address.slice(4), 36)) return false;
  return address.slice(68) === digest([NETWORK, 'address', address.slice(4, 68)]).slice(0, 8);
}

export function makeWallet() {
  const { privateKey, publicKey } = generateKeyPairSync('ml-dsa-44');
  return { address: addressFor(publicKey.export({ type: 'spki', format: 'der' })),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

export function subsidy(height) {
  requireRule(integer(height, 0, Number.MAX_SAFE_INTEGER), 'Invalid height');
  if (height === 0) return 0;
  return Math.floor(50 * COIN / 2 ** Math.floor(height / HALVING));
}

const outpoint = (id, index) => `${id}:${index}`;
const outputs = tx => tx.outputs.map(({ address, value }) => [address, value]);
const unsigned = tx => tx.kind === 'coinbase'
  ? ['coinbase', tx.height, outputs(tx)]
  : ['transfer', tx.inputs.map(({ txid, index }) => [txid, index]), outputs(tx)];
export const txId = tx => digest([NETWORK, 'txid', unsigned(tx)]);
const sigMessage = (tx, pos) => encode([NETWORK, 'ml-dsa-44-transfer-v1', unsigned(tx), pos]);

export function merkleRoot(txs) {
  let level = txs.map(tx => digest([NETWORK, 'leaf', unsigned(tx),
    tx.kind === 'coinbase' ? [] : tx.inputs.map(i => [i.publicKey, i.signature])]));
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(digest([NETWORK, 'branch', level[i], level[i + 1] ?? level[i]]));
    }
    level = next;
  }
  return level[0];
}

export const blockHash = block => digest([NETWORK, 'block', block.height, block.prev, block.root, block.nonce]);

function checkOutput(o, min) {
  requireRule(exact(o, ['address', 'value']) && isAddress(o.address) &&
    integer(o.value, min, MAX_MONEY), 'Invalid output');
  return o.value;
}

function applyTransfer(tx, utxos, height) {
  requireRule(exact(tx, ['kind', 'inputs', 'outputs']) && tx.kind === 'transfer' &&
    Array.isArray(tx.inputs) && tx.inputs.length >= 1 && tx.inputs.length <= MAX_ENTRIES &&
    Array.isArray(tx.outputs) && tx.outputs.length >= 1 && tx.outputs.length <= MAX_ENTRIES, 'Invalid transfer');
  let received = 0;
  for (const o of tx.outputs) received = safeAdd(received, checkOutput(o, 1));
  const spent = new Set();
  let paid = 0;
  for (const input of tx.inputs) {
    requireRule(exact(input, ['txid', 'index', 'publicKey', 'signature']) && hex(input.txid, 32) &&
      integer(input.index, 0, MAX_ENTRIES - 1) && hex(input.publicKey, 1334) &&
      hex(input.signature, 2420), 'Invalid input');
    const ref = outpoint(input.txid, input.index);
    requireRule(!spent.has(ref), 'Duplicate input');
    spent.add(ref);
  }
  for (const [pos, input] of tx.inputs.entries()) {
    const ref = outpoint(input.txid, input.index);
    const coin = utxos.get(ref);
    requireRule(coin, 'Missing or already spent output');
    requireRule(!coin.coinbase || height - coin.height >= MATURITY, 'Immature mining reward');
    const der = Buffer.from(input.publicKey, 'hex');
    let pub;
    try { pub = createPublicKey({ key: der, type: 'spki', format: 'der' }); } catch { /* rejected below */ }
    requireRule(pub?.asymmetricKeyType === 'ml-dsa-44' && pub.export({ type: 'spki', format: 'der' }).equals(der),
      'Invalid ML-DSA-44 public key');
    requireRule(addressFor(der) === coin.address, 'Public key does not own output');
    requireRule(verify(null, sigMessage(tx, pos), pub, Buffer.from(input.signature, 'hex')), 'Invalid signature');
    paid = safeAdd(paid, coin.value);
  }
  requireRule(paid >= received, 'Outputs exceed inputs');
  const id = txId(tx);
  tx.outputs.forEach((_, index) => requireRule(!utxos.has(outpoint(id, index)), 'Output already exists'));
  for (const ref of spent) utxos.delete(ref);
  addOutputs(utxos, tx, id, height, false);
  return paid - received;
}

function addOutputs(utxos, tx, id, height, coinbase) {
  tx.outputs.forEach((o, index) => {
    if (o.value > 0) utxos.set(outpoint(id, index), { ...o, txid: id, index, height, coinbase });
  });
}

export class Chain {
  #blocks = [];
  #utxos = new Map();

  constructor(blocks = []) {
    requireRule(Array.isArray(blocks), 'Invalid block list');
    for (const block of blocks) this.append(block);
  }

  get blocks() { return structuredClone(this.#blocks); }
  get height() { return this.#blocks.length; }
  get tip() { return this.#blocks.at(-1)?.hash ?? GENESIS; }

  #validateTransfers(txs, utxos, height) {
    requireRule(Array.isArray(txs) && txs.length <= MAX_TRANSFERS, 'Too many transfers; mine queued transfers first');
    let fees = 0;
    for (const tx of txs) fees = safeAdd(fees, applyTransfer(tx, utxos, height));
    return fees;
  }

  #coinbase(address, fees = 0) {
    return { kind: 'coinbase', height: this.height + 1,
      outputs: [{ address, value: safeAdd(subsidy(this.height + 1), fees) }] };
  }

  #blockSizeCheck(txs) {
    requireRule(encode(txs).length <= MAX_BLOCK_BYTES, 'Block transaction data exceeds size limit');
  }

  append(block) {
    const height = this.height + 1;
    requireRule(exact(block, ['height', 'prev', 'root', 'nonce', 'hash', 'txs']) && block.height === height &&
      block.prev === this.tip && integer(block.nonce, 0, Number.MAX_SAFE_INTEGER) &&
      hex(block.hash, 32) && hex(block.root, 32) && Array.isArray(block.txs) &&
      block.txs.length >= 1 && block.txs.length <= MAX_TRANSFERS + 1, 'Invalid block header or link');
    this.#blockSizeCheck(block.txs);
    requireRule(block.hash.startsWith(WORK_PREFIX) && blockHash(block) === block.hash, 'Invalid proof of work');
    const [reward, ...txs] = block.txs;
    requireRule(exact(reward, ['kind', 'height', 'outputs']) && reward.kind === 'coinbase' && reward.height === height &&
      Array.isArray(reward.outputs) && reward.outputs.length === 1, 'Invalid mining reward');
    const amount = checkOutput(reward.outputs[0], 0);
    const utxos = new Map(this.#utxos);
    const fees = this.#validateTransfers(txs, utxos, height);
    requireRule(amount === safeAdd(subsidy(height), fees), 'Incorrect mining reward');
    requireRule(merkleRoot(block.txs) === block.root, 'Invalid transaction commitment');
    addOutputs(utxos, reward, txId(reward), height, true);
    this.#blocks.push(structuredClone(block));
    this.#utxos = utxos;
  }

  checkPending(txs) {
    const fees = this.#validateTransfers(txs, new Map(this.#utxos), this.height + 1);
    // Any real address is the same encoded length as this placeholder.
    this.#blockSizeCheck([this.#coinbase(`pql1${'0'.repeat(72)}`, fees), ...txs]);
    return fees;
  }

  mine(address, txs = []) {
    requireRule(isAddress(address), 'Invalid mining address');
    const fees = this.checkPending(txs);
    const all = [this.#coinbase(address, fees), ...txs];
    const block = { height: this.height + 1, prev: this.tip, root: merkleRoot(all), nonce: 0, hash: '', txs: all };
    for (;;) {
      block.hash = blockHash(block);
      if (block.hash.startsWith(WORK_PREFIX)) break;
      requireRule(block.nonce < Number.MAX_SAFE_INTEGER, 'Proof-of-work nonce exhausted');
      block.nonce++;
    }
    this.append(block);
    return structuredClone(block);
  }

  balance(address) {
    requireRule(isAddress(address), 'Invalid address');
    const result = { spendable: 0, immature: 0 };
    for (const o of this.#utxos.values()) {
      if (o.address !== address) continue;
      const field = o.coinbase && this.height + 1 - o.height < MATURITY ? 'immature' : 'spendable';
      result[field] = safeAdd(result[field], o.value);
    }
    return result;
  }

  transfer(wallet, address, value, fee, pending = []) {
    requireRule(isAddress(address) && integer(value, 1, MAX_MONEY) && integer(fee, 0, MAX_MONEY), 'Invalid transfer amount or address');
    this.checkPending(pending);
    const pub = createPublicKey(wallet.privateKey);
    requireRule(pub.asymmetricKeyType === 'ml-dsa-44', 'Expected an ML-DSA-44 wallet');
    const der = pub.export({ type: 'spki', format: 'der' });
    requireRule(addressFor(der) === wallet.address, 'Wallet address does not match its private key');
    const publicKey = der.toString('hex');
    const excluded = new Set(pending.flatMap(tx => tx.inputs.map(i => outpoint(i.txid, i.index))));
    const target = safeAdd(value, fee);
    let total = 0;
    const inputs = [];
    const coins = [...this.#utxos.values()].filter(coin => coin.address === wallet.address &&
      (!coin.coinbase || this.height + 1 - coin.height >= MATURITY) && !excluded.has(outpoint(coin.txid, coin.index)));
    coins.sort((a, b) => b.value - a.value);
    for (const coin of coins.slice(0, MAX_ENTRIES)) {
      total = safeAdd(total, coin.value);
      inputs.push({ txid: coin.txid, index: coin.index, publicKey, signature: '' });
      if (total >= target) break;
    }
    requireRule(total >= target, 'Insufficient spendable funds within the input limit');
    const tx = { kind: 'transfer', inputs, outputs: [{ address, value }] };
    if (total > target) tx.outputs.push({ address: wallet.address, value: total - target });
    inputs.forEach((input, pos) => { input.signature = sign(null, sigMessage(tx, pos), wallet.privateKey).toString('hex'); });
    this.checkPending([...pending, tx]);
    return tx;
  }
}

export function parseCoins(text) {
  const m = /^(0|[1-9][0-9]{0,7})(?:\.([0-9]{1,8}))?$/.exec(text);
  requireRule(m && m[0] === text, 'Amount must be a decimal with up to 8 fractional digits');
  const v = Number(m[1]) * COIN + Number((m[2] ?? '').padEnd(8, '0'));
  requireRule(integer(v, 0, MAX_MONEY), 'Amount exceeds money range');
  return v;
}

export function formatCoins(value) {
  return `${Math.floor(value / COIN)}.${String(value % COIN).padStart(8, '0')}`;
}
