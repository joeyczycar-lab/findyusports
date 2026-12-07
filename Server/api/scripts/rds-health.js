/**
 * RDS 实例健康自检（只读，不产生费用）
 *
 * 用途：收录/导入前后快速判断生产库是否可用，以及实例是否临近到期、
 * 账户余额是否足够续费。避免再次把「到期锁定」误判成 SSL/网络问题。
 *
 * 用法：cd Server/api && node scripts/rds-health.js
 * 退出码：0 正常；1 实例锁定或 7 天内到期；2 缺少凭据或接口异常
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const https = require('https');

// 读取 Server/api/.env（避免额外依赖 dotenv，脚本可在仓库任意位置执行）
(function loadEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
})();

const AK = process.env.OSS_ACCESS_KEY_ID;
const SK = process.env.OSS_ACCESS_KEY_SECRET;
const REGION = process.env.RDS_REGION || 'cn-hangzhou';
const ID = process.env.RDS_INSTANCE_ID || 'pgm-bp13c80a190u3sk6';

function pe(s) {
  return encodeURIComponent(s).replace(/\+/g, '%20').replace(/\*/g, '%2A').replace(/%7E/g, '~');
}

function call(host, action, version, extra) {
  const params = Object.assign(
    {
      Action: action,
      Format: 'JSON',
      Version: version,
      AccessKeyId: AK,
      SignatureMethod: 'HMAC-SHA1',
      SignatureVersion: '1.0',
      SignatureNonce: crypto.randomBytes(16).toString('hex'),
      Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    },
    extra || {},
  );
  const qs = Object.keys(params)
    .sort()
    .map((k) => pe(k) + '=' + pe(String(params[k])))
    .join('&');
  const sig = crypto.createHmac('sha1', SK + '&').update('GET&' + pe('/') + '&' + pe(qs)).digest('base64');
  const url = 'https://' + host + '/?Signature=' + pe(sig) + '&' + qs;
  return new Promise((resolve) => {
    const req = https.get(url, { timeout: 20000 }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve(b));
    });
    req.on('error', (e) => resolve('ERR:' + e.message));
    req.on('timeout', () => { req.destroy(); resolve('ERR:timeout'); });
  });
}

(async () => {
  if (!AK || !SK) {
    console.error('❌ 未读到 OSS_ACCESS_KEY_ID / OSS_ACCESS_KEY_SECRET（检查 Server/api/.env）');
    process.exit(2);
  }

  const attrRaw = await call('rds.aliyuncs.com', 'DescribeDBInstanceAttribute', '2014-08-15', {
    RegionId: REGION,
    DBInstanceId: ID,
  });
  let attr;
  try {
    attr = JSON.parse(attrRaw).Items.DBInstanceAttribute[0];
  } catch (e) {
    console.error('❌ DescribeDBInstanceAttribute 失败：' + String(attrRaw).slice(0, 200));
    process.exit(2);
  }

  const balRaw = await call('business.aliyuncs.com', 'QueryAccountBalance', '2017-12-14');
  let balance = '未知';
  try {
    balance = JSON.parse(balRaw).Data.AvailableAmount + ' CNY';
  } catch (e) {
    /* 忽略，余额非必需 */
  }

  const expire = new Date(attr.ExpireTime);
  const daysLeft = Math.floor((expire.getTime() - Date.now()) / 86400000);

  console.log('实例      : ' + attr.DBInstanceId + '（' + attr.Engine + ' ' + attr.EngineVersion + ' / ' + attr.DBInstanceClass + '）');
  console.log('运行状态  : ' + attr.DBInstanceStatus + (attr.LockMode && attr.LockMode !== 'Unlock' ? '  ⚠ 锁定态 ' + attr.LockMode : ''));
  console.log('到期时间  : ' + (isNaN(expire) ? attr.ExpireTime : expire.toISOString()) + (isNaN(expire) ? '' : daysLeft < 0 ? '（已到期 ' + -daysLeft + ' 天）' : '（剩 ' + daysLeft + ' 天）'));
  console.log('付费类型  : ' + attr.PayType + '；账户可用余额 ' + balance);

  const locked = attr.LockMode && attr.LockMode !== 'Unlock';
  if (locked) {
    console.error('❌ 实例处于锁定态（' + (attr.LockReason || '') + '），库不可连接 → 需先续费/解锁，再谈导入。');
    process.exit(1);
  }
  if (!isNaN(expire) && daysLeft < 7) {
    console.warn('⚠ 实例 ' + daysLeft + ' 天后到期，请提前续费，否则到期后会再次锁库。');
    process.exit(1);
  }
  console.log('✅ 实例状态正常，可继续收录/导入。');
})();
