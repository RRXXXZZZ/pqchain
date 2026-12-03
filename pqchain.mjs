import { randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Chain, COIN, MATURITY, NETWORK, formatCoins, makeWallet, parseCoins, txId } from './chain.mjs';

const help = `PQChain local prototype
  node pqchain.mjs demo
  node pqchain.mjs init
  node pqchain.mjs wallet-new <wallet.json>
  node pqchain.mjs mine <address> [count: 1-1000]
  node pqchain.mjs send <wallet.json> <recipient-address> <amount> [fee: 0.001]
  node pqchain.mjs balance <address>
  node pqchain.mjs status
  node pqchain.mjs verify

Ledger path: PQCHAIN_STATE or ./pqchain-local.json
Amounts are in demo PQ units. Wallet files contain unencrypted private keys.`;

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const writeNew = (path, value) => writeFileSync(path, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
const file = resolve(process.env.PQCHAIN_STATE || 'pqchain-local.json');
const print = value => console.log(JSON.stringify(value, null, 2));
const display = ({ spendable, immature }) => ({
  spendableForNextBlock: formatCoins(spendable), immature: formatCoins(immature),
});

function withLock(fn) {
  const path = `${file}.lock`;
  let handle;
  try { handle = openSync(path, 'wx', 0o600); } catch (err) {
    if (err.code === 'EEXIST') throw new Error(`Ledger is locked (${path}); check for a running writer`);
    throw err;
  }
  try { return fn(); } finally {
    closeSync(handle);
    unlinkSync(path);
  }
}

function load() {
  const { network, blocks, pending } = readJson(file);
  if (network !== NETWORK || !Array.isArray(blocks) || !Array.isArray(pending)) throw new Error('Invalid local ledger');
  const chain = new Chain(blocks);
  chain.checkPending(pending);
  return { chain, pending };
}

function save(chain, pending) {
  const temp = `${file}.${randomUUID()}.tmp`;
  writeNew(temp, { network: NETWORK, blocks: chain.blocks, pending });
  try { renameSync(temp, file); } catch (err) { unlinkSync(temp); throw err; }
}

function demo() {
  const chain = new Chain();
  const alice = makeWallet();
  const bob = makeWallet();
  chain.mine(alice.address);
  for (let i = 1; i < MATURITY; i++) chain.mine(alice.address);
  const tx = chain.transfer(alice, bob.address, parseCoins('1.25'), parseCoins('0.001'));
  const block = chain.mine(alice.address, [tx]);
  const verified = new Chain(chain.blocks);
  print({ network: NETWORK, height: verified.height, bobReceivedPQ: formatCoins(verified.balance(bob.address).spendable),
    feePQ: '0.00100000', blockRewardPQ: formatCoins(block.txs[0].outputs[0].value),
    signature: 'ML-DSA-44', signatureBytes: tx.inputs[0].signature.length / 2,
    txid: txId(tx), block: block.hash, chainVerified: true });
}

function main([command = 'help', ...args]) {
  const counts = { demo: [0, 0], init: [0, 0], 'wallet-new': [1, 1], mine: [1, 2], send: [3, 4],
    balance: [1, 1], status: [0, 0], verify: [0, 0] };
  if (command === 'help' || command === '--help') return console.log(help);
  if (!Object.hasOwn(counts, command) || args.length < counts[command][0] || args.length > counts[command][1]) {
    throw new Error(`Invalid command or arguments\n${help}`);
  }
  if (command === 'demo') return demo();
  if (command === 'init') return withLock(() => {
    writeNew(file, { network: NETWORK, blocks: [], pending: [] });
    print({ ledger: file, network: NETWORK });
  });
  if (command === 'wallet-new') {
    const wallet = makeWallet();
    const path = resolve(args[0]);
    writeNew(path, wallet);
    return print({ wallet: path, address: wallet.address });
  }
  if (command === 'send') return withLock(() => {
    const { chain, pending } = load();
    const tx = chain.transfer(readJson(resolve(args[0])), args[1], parseCoins(args[2]), parseCoins(args[3] ?? '0.001'), pending);
    save(chain, [...pending, tx]);
    print({ txid: txId(tx), status: 'pending' });
  });
  if (command === 'mine') return withLock(() => {
    if (args[1] !== undefined && !/^(?:[1-9][0-9]{0,2}|1000)$/.test(args[1])) throw new Error('Count must be 1-1000');
    const count = Number(args[1] ?? 1);
    const { chain, pending } = load();
    const first = chain.mine(args[0], pending);
    for (let i = 1; i < count; i++) chain.mine(args[0]);
    save(chain, []);
    print({ mined: count, height: chain.height, tip: chain.tip, transfersConfirmed: first.txs.length - 1 });
  });
  const { chain, pending } = load();
  if (command === 'balance') return print({ address: args[0], ...display(chain.balance(args[0])) });
  print({ network: NETWORK, height: chain.height, tip: chain.tip, pending: pending.length,
    ...(command === 'verify' ? { chainVerified: true } : { miningSubsidyUnit: `${COIN} atoms per PQ` }) });
}

try { main(process.argv.slice(2)); } catch (err) {
  console.error(`PQChain: ${err.message}`);
  process.exitCode = 1;
}
