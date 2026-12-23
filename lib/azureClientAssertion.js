/**
 * Entra client-credentials helpers. Supports a client secret or a certificate assertion.
 */
import crypto from 'crypto';
import fs from 'fs';

function trim(v) {
  return v == null ? '' : String(v).trim();
}

function b64url(value) {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function loadPem({ inline = '', filePath = '' } = {}) {
  const direct = trim(inline);
  if (direct) return direct.replace(/\\n/g, '\n');
  const path = trim(filePath);
  if (!path) return '';
  try {
    return trim(fs.readFileSync(path, 'utf8'));
  } catch {
    return '';
  }
}

export function hasAppCredential(cfg) {
  return Boolean(
    trim(cfg?.clientSecret)
    || (trim(cfg?.clientCertificate) && trim(cfg?.clientPrivateKey)),
  );
}

function certDer(certPem) {
  const body = trim(certPem)
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/\s+/g, '');
  if (!body) throw new Error('Certificate PEM is empty');
  return Buffer.from(body, 'base64');
}

export function certificateThumbprintX5t(certPem) {
  return b64url(crypto.createHash('sha1').update(certDer(certPem)).digest());
}

export function buildClientAssertion({ tenantId, clientId, clientCertificate, clientPrivateKey }) {
  const tenant = trim(tenantId);
  const id = trim(clientId);
  const cert = trim(clientCertificate);
  const key = trim(clientPrivateKey);
  if (!tenant || !id || !cert || !key) {
    throw new Error('Certificate assertion needs tenant ID, client ID, certificate, and private key');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    x5t: certificateThumbprintX5t(cert),
  };
  const payload = {
    aud: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    iss: id,
    sub: id,
    jti: crypto.randomUUID(),
    nbf: now,
    exp: now + 600,
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), key);
  return `${unsigned}.${b64url(signature)}`;
}

export function applyClientCredential(body, cfg) {
  const secret = trim(cfg?.clientSecret);
  if (secret) {
    body.set('client_secret', secret);
    return 'secret';
  }
  const cert = trim(cfg?.clientCertificate);
  const key = trim(cfg?.clientPrivateKey);
  if (cert && key) {
    body.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
    body.set('client_assertion', buildClientAssertion({
      tenantId: cfg.tenantId,
      clientId: cfg.clientId,
      clientCertificate: cert,
      clientPrivateKey: key,
    }));
    return 'certificate';
  }
  return null;
}
