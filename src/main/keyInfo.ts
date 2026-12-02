/**
 * 鍵・証明書・署名ファイルの中身を読む (.asc / .gpg / .pem / .crt / .pub / authorized_keys など)。
 * 秘密鍵の中身は返さず、「秘密鍵であること」だけを返す。
 */
import { promises as fs } from 'fs'
import { X509Certificate, createHash, createPublicKey } from 'crypto'
import type { KeyBlock, KeyFileInfo } from '../shared/types'

const PGP_ALGO: Record<number, string> = {
  1: 'RSA',
  2: 'RSA (暗号化のみ)',
  3: 'RSA (署名のみ)',
  16: 'ElGamal',
  17: 'DSA',
  18: 'ECDH',
  19: 'ECDSA',
  22: 'EdDSA',
  25: 'X25519',
  27: 'Ed25519',
  28: 'X448',
  29: 'Ed448'
}
const PGP_HASH: Record<number, string> = {
  1: 'MD5',
  2: 'SHA-1',
  8: 'SHA-256',
  9: 'SHA-384',
  10: 'SHA-512',
  11: 'SHA-224'
}

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex').toUpperCase()
const date = (sec: number): string => new Date(sec * 1000).toISOString()

interface Packet {
  tag: number
  body: Buffer
}

/** OpenPGP のパケットを順に取り出す */
function packets(buf: Buffer): Packet[] {
  const out: Packet[] = []
  let i = 0
  while (i < buf.length && out.length < 200) {
    const h = buf[i++]
    if (!(h & 0x80)) break
    let tag: number
    let len: number
    if (h & 0x40) {
      tag = h & 0x3f
      const l1 = buf[i++]
      if (l1 < 192) len = l1
      else if (l1 < 224) len = ((l1 - 192) << 8) + buf[i++] + 192
      else if (l1 === 255) {
        len = buf.readUInt32BE(i)
        i += 4
      } else {
        // 部分長 (圧縮・暗号化データ)。中身は読まないので残りすべてとする
        len = buf.length - i
      }
    } else {
      tag = (h >> 2) & 0x0f
      const lt = h & 3
      if (lt === 0) len = buf[i++]
      else if (lt === 1) {
        len = buf.readUInt16BE(i)
        i += 2
      } else if (lt === 2) {
        len = buf.readUInt32BE(i)
        i += 4
      } else len = buf.length - i
    }
    out.push({ tag, body: buf.subarray(i, i + len) })
    i += len
  }
  return out
}

function pgpKey(p: Packet): Record<string, string> {
  const b = p.body
  const ver = b[0]
  const fields: Record<string, string> = { 種類: p.tag === 6 || p.tag === 5 ? '主鍵' : '副鍵' }
  if (ver === 4) {
    const created = b.readUInt32BE(1)
    const algo = b[5]
    const fp = createHash('sha1')
      .update(Buffer.concat([Buffer.from([0x99, b.length >> 8, b.length & 0xff]), b]))
      .digest()
    fields['アルゴリズム'] = PGP_ALGO[algo] ?? `#${algo}`
    if (algo >= 1 && algo <= 3) fields['鍵長'] = `${b.readUInt16BE(6)} bit`
    fields['作成日'] = date(created)
    fields['フィンガープリント'] = hex(fp)
      .replace(/(.{4})/g, '$1 ')
      .trim()
    fields['鍵 ID'] = hex(fp.subarray(12))
  } else {
    fields['バージョン'] = String(ver)
  }
  return fields
}

function pgpSignature(b: Buffer): Record<string, string> {
  const f: Record<string, string> = {}
  if (b[0] !== 4 && b[0] !== 5) return { バージョン: String(b[0]) }
  f['アルゴリズム'] = PGP_ALGO[b[2]] ?? `#${b[2]}`
  f['ハッシュ'] = PGP_HASH[b[3]] ?? `#${b[3]}`
  const readSub = (start: number, len: number): void => {
    let i = start
    const end = start + len
    while (i < end) {
      let l = b[i++]
      if (l >= 192 && l < 255) l = ((l - 192) << 8) + b[i++] + 192
      else if (l === 255) {
        l = b.readUInt32BE(i)
        i += 4
      }
      const type = b[i] & 0x7f
      const data = b.subarray(i + 1, i + l)
      if (type === 2) f['署名日時'] = date(data.readUInt32BE(0))
      if (type === 16) f['署名した鍵 ID'] = hex(data)
      if (type === 33)
        f['署名した鍵の指紋'] = hex(data.subarray(1))
          .replace(/(.{4})/g, '$1 ')
          .trim()
      if (type === 28) f['署名者'] = data.toString('utf8')
      i += l
    }
  }
  const hashedLen = b.readUInt16BE(4)
  readSub(6, hashedLen)
  const u = 6 + hashedLen
  readSub(u + 2, b.readUInt16BE(u))
  return f
}

function parsePgp(armor: string, label: string): KeyBlock {
  const headers: Record<string, string> = {}
  const lines = armor.split(/\r?\n/)
  let i = 1
  for (; i < lines.length && lines[i].trim() !== ''; i++) {
    const m = /^([\w-]+):\s*(.*)$/.exec(lines[i])
    if (m) headers[m[1]] = m[2]
    else break
  }
  const body = lines
    .slice(i)
    .filter((l) => !l.startsWith('-----') && !l.startsWith('='))
    .join('')
  const kind = /PRIVATE/.test(label)
    ? 'PGP 秘密鍵'
    : /PUBLIC KEY/.test(label)
      ? 'PGP 公開鍵'
      : /SIGNATURE/.test(label)
        ? 'PGP 署名'
        : /MESSAGE/.test(label)
          ? 'PGP 暗号化メッセージ'
          : `PGP ${label}`
  const block: KeyBlock = {
    kind,
    label,
    fields: { ...headers },
    sub: [],
    secret: /PRIVATE/.test(label)
  }
  if (block.secret) return block
  try {
    const ps = packets(Buffer.from(body, 'base64'))
    for (const p of ps) {
      if (p.tag === 6 || p.tag === 14) block.sub.push(pgpKey(p))
      else if (p.tag === 13) block.sub.push({ 'ユーザー ID': p.body.toString('utf8') })
      else if (p.tag === 2) block.sub.push({ 種類: '署名', ...pgpSignature(p.body) })
      else if (p.tag === 1) block.sub.push({ 種類: '暗号化された鍵 (受取人)' })
    }
  } catch {
    /* 読めない部分は無視 */
  }
  return block
}

function parsePem(pem: string, label: string): KeyBlock {
  const secret = /PRIVATE/.test(label)
  const block: KeyBlock = { kind: label, label, fields: {}, sub: [], secret }
  if (secret) {
    block.kind = '秘密鍵'
    block.fields['形式'] = label
    block.fields['パスフレーズ'] =
      /ENCRYPTED/.test(label) || /Proc-Type: 4,ENCRYPTED/.test(pem) ? 'あり' : 'なし（注意）'
    return block
  }
  try {
    if (label === 'CERTIFICATE') {
      const c = new X509Certificate(pem)
      block.kind = 'X.509 証明書'
      block.fields = {
        発行先: c.subject.replace(/\n/g, ', '),
        発行者: c.issuer.replace(/\n/g, ', '),
        有効期間の開始: new Date(c.validFrom).toISOString(),
        有効期間の終了: new Date(c.validTo).toISOString(),
        シリアル番号: c.serialNumber,
        'SHA-256 指紋': c.fingerprint256,
        ...(c.subjectAltName ? { 別名: c.subjectAltName } : {}),
        CA: c.ca ? 'はい' : 'いいえ'
      }
      const k = c.publicKey
      block.fields['公開鍵'] =
        `${k.asymmetricKeyType ?? ''} ${k.asymmetricKeyDetails?.modulusLength ?? k.asymmetricKeyDetails?.namedCurve ?? ''}`.trim()
      block.expired = Date.now() > new Date(c.validTo).getTime()
    } else if (/PUBLIC KEY/.test(label)) {
      const k = createPublicKey(pem)
      block.kind = '公開鍵'
      block.fields = {
        アルゴリズム: k.asymmetricKeyType ?? '',
        ...(k.asymmetricKeyDetails?.modulusLength
          ? { 鍵長: `${k.asymmetricKeyDetails.modulusLength} bit` }
          : {}),
        ...(k.asymmetricKeyDetails?.namedCurve ? { 曲線: k.asymmetricKeyDetails.namedCurve } : {}),
        'SHA-256 指紋': createHash('sha256')
          .update(k.export({ type: 'spki', format: 'der' }))
          .digest('base64')
      }
    } else if (/CERTIFICATE REQUEST/.test(label)) {
      block.kind = '証明書署名要求 (CSR)'
    }
  } catch (e) {
    block.fields['エラー'] = (e as Error).message
  }
  return block
}

/** OpenSSH 公開鍵 1 行 (ssh-ed25519 AAAA... comment) */
function parseSshLine(line: string): KeyBlock | null {
  const m = /^(?:(\S+)\s+)?((?:ssh|ecdsa|sk)-[\w@.-]+)\s+([A-Za-z0-9+/=]+)(?:\s+(.*))?$/.exec(
    line.trim()
  )
  if (!m) return null
  const blob = Buffer.from(m[3], 'base64')
  const fields: Record<string, string> = {
    種類: m[2],
    'SHA-256 指紋':
      'SHA256:' + createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')
  }
  if (m[2] === 'ssh-rsa') {
    try {
      let i = 0
      const next = (): Buffer => {
        const l = blob.readUInt32BE(i)
        const v = blob.subarray(i + 4, i + 4 + l)
        i += 4 + l
        return v
      }
      next()
      next()
      const n = next()
      fields['鍵長'] = `${(n.length - (n[0] === 0 ? 1 : 0)) * 8} bit`
    } catch {
      /* noop */
    }
  }
  if (m[4]) fields['コメント'] = m[4]
  if (m[1]) fields['オプション / ホスト'] = m[1]
  return { kind: 'SSH 公開鍵', label: m[2], fields, sub: [], secret: false }
}

export async function inspectKeyFile(p: string): Promise<KeyFileInfo> {
  const st = await fs.stat(p)
  if (st.size > 2 * 1024 * 1024) throw new Error('ファイルが大きすぎます')
  const buf = await fs.readFile(p)
  const text = buf.toString('utf8')
  const blocks: KeyBlock[] = []
  const re = /-----BEGIN ([A-Z0-9 ]+)-----[\s\S]*?-----END \1-----/g
  for (const m of text.matchAll(re)) {
    const label = m[1]
    if (label.startsWith('PGP')) blocks.push(parsePgp(m[0], label.replace(/^PGP /, '')))
    else if (label === 'OPENSSH PRIVATE KEY')
      blocks.push({
        kind: 'SSH 秘密鍵',
        label,
        fields: { 形式: 'OpenSSH' },
        sub: [],
        secret: true
      })
    else blocks.push(parsePem(m[0], label))
  }
  if (blocks.length === 0) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim() || line.startsWith('#')) continue
      const b = parseSshLine(line)
      if (b) blocks.push(b)
    }
  }
  // 文字ではない (バイナリの .gpg / .sig / .der)
  if (blocks.length === 0 && buf.includes(0)) {
    if (buf[0] & 0x80) {
      const block = parsePgp(`x\n\n${buf.toString('base64')}`, 'BINARY')
      block.kind = 'OpenPGP (バイナリ)'
      blocks.push(block)
    } else {
      try {
        const c = new X509Certificate(buf)
        blocks.push(parsePem(c.toString(), 'CERTIFICATE'))
      } catch {
        /* noop */
      }
    }
  }
  return { blocks, hasSecret: blocks.some((b) => b.secret) }
}
