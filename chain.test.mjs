import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createPublicKey } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Chain, COIN, HALVING, MATURITY, MAX_MONEY, blockHash, isAddress, makeWallet,
  merkleRoot, parseCoins, subsidy, txId } from './chain.mjs';

const alice = makeWallet();
const bob = makeWallet();
const chain = new Chain();
for (let i = 0; i < MATURITY; i++) chain.mine(alice.address);
const blocks = chain.blocks;
const pay = () => chain.transfer(alice, bob.address, parseCoins('1.25'), parseCoins('0.001'));
const flip = text => (text[0] === '0' ? '1' : '0') + text.slice(1);
const candidate = () => new Chain(blocks).mine(alice.address, [pay()]);
function rework(block) {
  block.root = merkleRoot(block.txs);
  block.nonce = 0;
  while (!(block.hash = blockHash(block)).startsWith('00')) block.nonce++;
  return block;
}

test('height zero is empty; halvings and integer accounting stay below 21 million', () => {
  assert.equal(subsidy(0), 0);
  assert.equal(subsidy(1), 50 * COIN);
  assert.equal(subsidy(HALVING - 1), 50 * COIN);
  assert.equal(subsidy(HALVING), 25 * COIN);
  assert.equal(subsidy(HALVING * 33), 0);
  let issuance = 0;
  for (let era = 0; era < 33; era++) issuance += subsidy(Math.max(1, era * HALVING)) * (HALVING - (era === 0));
  assert.equal(issuance, 2_099_994_997_690_000);
  assert(issuance < MAX_MONEY);
  assert.equal(parseCoins('0.00000001'), 1);
  for (const s of ['-0', '1e2', '1\n', '0.000000001', '21000000.00000001']) assert.throws(() => parseCoins(s));
});

test('address checksum detects a typo', () => {
  assert(isAddress(alice.address));
  assert(!isAddress(alice.address.slice(0, -1) + (alice.address.endsWith('0') ? '1' : '0')));
});

test('mining, signing, fees, change and replay agree', () => {
  const replica = new Chain(blocks);
  const tx = pay();
  assert.equal(tx.inputs[0].signature.length / 2, 2420);
  assert.equal(tx.outputs[1].value, parseCoins('48.749'));
  const block = replica.mine(alice.address, [tx]);
  assert.equal(block.txs[0].outputs[0].value, parseCoins('50.001'));
  const reloaded = new Chain(replica.blocks);
  assert.equal(reloaded.balance(bob.address).spendable, parseCoins('1.25'));
  assert.equal(reloaded.tip, block.hash);
  assert.equal(reloaded.balance(alice.address).spendable, parseCoins('98.749'));
});

test('a reward first becomes spendable 100 blocks after it was mined', () => {
  const young = new Chain(blocks.slice(0, -1));
  assert.equal(young.balance(alice.address).spendable, 0);
  assert.throws(() => young.transfer(alice, bob.address, COIN, 0), /Insufficient/);
  assert.throws(() => young.checkPending([pay()]), /Immature/);
  assert.equal(chain.balance(alice.address).spendable, 50 * COIN);
});

test('wrong private key does not authorize an output', () => {
  assert.throws(() => chain.transfer({ ...bob, address: alice.address }, bob.address, COIN, 0), /does not match/);
  const tx = pay();
  tx.inputs[0].publicKey = createPublicKey(bob.privateKey).export({ type: 'spki', format: 'der' }).toString('hex');
  assert.throws(() => chain.checkPending([tx]), /Public key does not own output/);
});

test('rejects a modified signature even after re-mining the block', () => {
  const block = candidate();
  const tx = block.txs[1];
  const originalId = txId(tx);
  tx.inputs[0].signature = flip(tx.inputs[0].signature);
  assert.equal(txId(tx), originalId);
  const replica = new Chain(blocks);
  assert.throws(() => replica.append(rework(block)), /Invalid signature/);
  assert.equal(replica.height, MATURITY);
  assert.equal(replica.balance(alice.address).spendable, 50 * COIN);
});

test('changing the payee or amount invalidates a signature', () => {
  const redirected = pay();
  redirected.outputs[0].address = makeWallet().address;
  assert.throws(() => chain.checkPending([redirected]), /Invalid signature/);
  const inflated = pay();
  inflated.outputs[0].value++;
  assert.throws(() => chain.checkPending([inflated]), /Invalid signature/);
});

test('rejects duplicate inputs, double spends and replayed transfers', () => {
  const tx = pay();
  const duplicate = structuredClone(tx);
  duplicate.inputs.push(duplicate.inputs[0]);
  assert.throws(() => chain.checkPending([duplicate]), /Duplicate input/);
  assert.throws(() => chain.checkPending([tx, pay()]), /already spent/);
  const replica = new Chain(blocks);
  replica.mine(alice.address, [tx]);
  assert.throws(() => replica.checkPending([tx]), /already spent/);
});

test('rejects excess rewards, invalid block links and invalid work', () => {
  const replica = new Chain(blocks);
  const block = candidate();
  block.txs[0].outputs[0].value++;
  assert.throws(() => replica.append(rework(block)), /Incorrect mining reward/);
  block.prev = flip(block.prev);
  assert.throws(() => replica.append(rework(block)), /Invalid block header or link/);
  const noWork = candidate();
  noWork.hash = flip(noWork.hash);
  assert.throws(() => replica.append(noWork), /Invalid proof of work/);
});

test('mined block commits to the transaction data', () => {
  const block = candidate();
  block.txs[0].outputs[0].address = bob.address;
  assert.throws(() => new Chain(blocks).append(block), /Invalid transaction commitment/);
});

test('CLI persists separate wallets, queued transfers and verified blocks', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pqchain-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('./pqchain.mjs', import.meta.url));
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], {
    cwd: dir, env: { ...process.env, PQCHAIN_STATE: join(dir, 'ledger.json') }, encoding: 'utf8', stdio: 'pipe',
  }));
  run('init');
  assert.throws(() => run('init'), /EEXIST/);
  const a = run('wallet-new', 'alice.json');
  const b = run('wallet-new', 'bob.json');
  if (process.platform !== 'win32') assert.equal(statSync(join(dir, 'alice.json')).mode & 0o077, 0);
  assert.equal(run('mine', a.address, '100').height, 100);
  assert.equal(run('send', 'alice.json', b.address, '1.25').status, 'pending');
  assert.equal(run('status').pending, 1);
  assert.equal(run('balance', b.address).spendableForNextBlock, '0.00000000');
  assert.equal(run('mine', a.address).transfersConfirmed, 1);
  assert.equal(run('verify').chainVerified, true);
  assert.equal(run('balance', b.address).spendableForNextBlock, '1.25000000');
});
