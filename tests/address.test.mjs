import test from 'node:test';
import assert from 'node:assert/strict';
import { isIP } from 'node:net';
import '../src/address.js';

const { parse, parseList } = globalThis.IPAddress;

test('only canonical dotted decimal IPv4 is accepted', () => {
  assert.deepEqual(parse(' 8.8.4.4 '), { ip: '8.8.4.4', version: 4, public: true, reason: '' });
  for (const value of [null, undefined, [], {}, 123, '', ' ', '0', '127.1', '1..2.3', '1.2.3.',
    '1.2.3.4.5', '256.0.0.1', '0.000.0.0', '001.2.3.4', '0x7f.0.0.1', '2130706433',
    '1.2.3.4:443', '+1.2.3.4', '1.2.3. 4', '１.２.３.４']) {
    assert.equal(parse(value), null, String(value));
  }
});

test('addresses are literals only, with no authority, paths, scopes or parameters', () => {
  for (const value of ['localhost', 'https://8.8.8.8/', '8.8.8.8/t', '8.8.8.8:80/', '8.8.8.8#x',
    '8.8.8.8?x', '8.8.8.8%00', '8.8.8.8@foo.bar', '8.8.8.8\\@127.0.0.1', '8.8.8.8\r\nHost:x',
    '8.8.8.8\0', '8.8.8.8\u200b', '[::1]', '[::1]:443', 'fe80::1%en0', '::ffff:127.1',
    '::ffff:001.2.3.4', '::ffff:256.1.2.3', '::ffff:1.2.3.4#', '1.2.3.4/24', 'abcd::1/64']) {
    assert.equal(parse(value), null, value);
  }
});

test('IPv6 compression uses the longest run, leftmost tie, lowercase and no single-word contraction', () => {
  for (const [input, normalized] of [
    ['::', '::'], ['0::1', '::1'], ['FFFF:0:0:0:0:0:0:0', 'ffff::'],
    ['ABCD:0:0:1:0:0:2:3', 'abcd::1:0:0:2:3'],
    ['1:0:0:2:0:0:0:3', '1:0:0:2::3'],
    ['2:3:4:5:6:7::8', '2:3:4:5:6:7:0:8'],
    ['2606:4700:4700:0000:0:0:0:1111', '2606:4700:4700::1111'],
    ['2001:db8::192.0.2.1', '2001:db8::c000:201'],
    ['FFFF:FFFF:FFFF:FFFF:FFFF:FFFF:255.255.255.255', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff']
  ]) {
    const item = parse(input);
    assert.equal(isIP(input), 6, input);
    assert.equal(item.version, 6);
    assert.equal(item.ip, normalized);
    assert.deepEqual(parse(normalized), item);
  }
  for (const invalid of [':', '1:', ':1', ':::', '::1:', '1::2::3', '1:::2', '1:2:3',
    '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7::8', '::1:2:3:4:5:6:7:8', '00000::',
    'dead:g::', '::1.2.3.4:1', '1.2.3.4::', '1:2:3:4:5:6:7:192.0.2.1']) {
    assert.equal(parse(invalid), null, invalid);
  }
});

test('IPv4-mapped IPv6 uses the underlying classification', () => {
  assert.deepEqual(parse('::ffff:8.8.8.8'), parse('8.8.8.8'));
  assert.deepEqual(parse('0000:0:0:0:0:FFFF:7f00:1'), parse('127.0.0.1'));
  assert.deepEqual(parse('::ffff:c0a8:2207'), parse('192.168.34.7'));
  assert.equal(parse('::ffff:0:192.168.1.1').public, false);
});

test('local, reserved and documentation ranges stay on the device', () => {
  for (const input of ['0.0.0.0', '0.255.255.255', '10.0.0.0', '100.64.0.0', '100.127.255.255',
    '127.255.255.255', '169.254.1.1', '172.16.0.0', '172.31.255.255', '192.0.0.170',
    '192.0.2.1', '192.88.99.1', '192.168.0.1', '198.18.0.1', '198.19.255.255', '198.51.100.1',
    '203.0.113.1', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255', '::',
    '::1', '::127.0.0.1', '::ffff:169.254.1.1', '64:ff9b::a00:1', '64:ff9b:1::2',
    '100::1', '2001::1', '2001:2::1', '2001:db8::1', '2002:7f00:1::1', '3fff:fff::1',
    'fc00::1', 'fdff::1', 'fe80::1', 'febf::1', 'fec0::1', 'ff02::1']) {
    const item = parse(input);
    assert.equal(item.public, false, input);
    assert.match(item.reason, /[\u4e00-\u9fff]/);
  }
  for (const input of ['1.1.1.1', '100.63.255.255', '100.128.0.0', '172.15.255.255', '172.32.0.0',
    '192.0.0.9', '192.0.0.10', '192.0.1.1', '198.20.0.1', '223.255.255.255', '2001:4860:4860::8888',
    '2606:4700:4700::1111', '2400:3200::1', '3fff:1000::1']) {
    assert.equal(parse(input).public, true, input);
  }
});

test('lists keep first-seen order, report malformed tokens and count equivalent literals once', () => {
  const list = parseList('\n  8.8.8.8，::FFFF:808:808, bad；2001:DB8::1、2001:db8:0:0::1\r\n8.8.8.8;999.1.1.1  ::1  ');
  assert.deepEqual(list.items.map(x => x.ip), ['8.8.8.8', '2001:db8::1', '::1']);
  assert.deepEqual(list.invalid, ['bad', '999.1.1.1']);
  assert.equal(list.duplicates, 3);
  assert.deepEqual(parseList(' \n,；;、'), { items: [], invalid: [], duplicates: 0 });
});
