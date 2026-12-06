import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import net from 'net';
import nodemailer from 'nodemailer';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const DATA_DIR = path.resolve(__dirname, '.data');
const PORTAL_STORE_PATH = path.resolve(DATA_DIR, 'associate-portal.json');

const VALID_CATEGORIES = [
  'Advocate',
  'DRT_Advocate',
  'High_Court_Advocate',
  'Valuer',
  'SARFAESI_Valuer',
  'Recovery_Seizure_Agent',
  'Employee',
] as const;

const ROLE_ALLOWED_TASKS: Record<string, string[]> = {
  Advocate: ['Suit_Filing', 'Legal_Notice'],
  DRT_Advocate: ['Suit_Filing', 'Legal_Notice'],
  High_Court_Advocate: ['Suit_Filing', 'Legal_Notice'],
  Valuer: ['Asset_Valuation'],
  SARFAESI_Valuer: ['Asset_Valuation'],
  Recovery_Seizure_Agent: ['Seizure_Execution'],
  Employee: ['Recovery_FollowUp', 'Legal_Notice'],
};

const BOOTSTRAP_ADMIN_EMAIL = 'manjuv.cb@gmail.com';
let FIREBASE_PROJECT_ID = 'orbital-alchemy-96vp2';
try {
  const fbCfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(fbCfgPath)) {
    const fbCfg = JSON.parse(fs.readFileSync(fbCfgPath, 'utf8'));
    if (typeof fbCfg?.projectId === 'string' && fbCfg.projectId) {
      FIREBASE_PROJECT_ID = fbCfg.projectId;
    }
  }
} catch {
  // Use default project ID
}

interface AssociatePortalStore {
  passcodes: Record<string, { salt: string; hash: string; claimedAt: string; category?: string }>;
  adminPasscode?: { salt: string; hash: string; claimedAt: string };
  revokedBeforeAll?: number;
  revokedBeforeByPerson?: Record<string, number>;
  taskUpdates: Record<
    string,
    {
      chargeId: string;
      personId: string;
      empanelmentCode: string;
      accountNo: string;
      taskType?: string;
      workStatus: 'Assigned' | 'In_Progress' | 'Completed' | 'Closed';
      additionalCharges?: number;
      notes?: string;
      seizureStatus?: string;
      noticeId?: string;
      noticeStatus?: string;
      deliveryStatus?: string;
      updatedAt: string;
    }
  >;
  recoveryNorms?: unknown[];
}

function readPortalStore(): AssociatePortalStore {
  try {
    if (fs.existsSync(PORTAL_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(PORTAL_STORE_PATH, 'utf8'));
      return {
        passcodes: parsed.passcodes ?? {},
        adminPasscode: parsed.adminPasscode,
        revokedBeforeAll: typeof parsed.revokedBeforeAll === 'number' ? parsed.revokedBeforeAll : undefined,
        revokedBeforeByPerson:
          parsed.revokedBeforeByPerson && typeof parsed.revokedBeforeByPerson === 'object'
            ? parsed.revokedBeforeByPerson
            : undefined,
        taskUpdates: parsed.taskUpdates ?? {},
        recoveryNorms: Array.isArray(parsed.recoveryNorms) ? parsed.recoveryNorms : undefined,
      };
    }
  } catch {
    // Fallback to empty store
  }
  return { passcodes: {}, taskUpdates: {} };
}

function writePortalStore(store: AssociatePortalStore) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(PORTAL_STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
}

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function verifyTimedEqual(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

interface AssociateTokenPayload {
  jti: string;
  iat?: number;
  role?: 'associate' | 'branch_admin';
  personId: string;
  empanelmentCode: string;
  name: string;
  category: string;
  exp: number;
}

const REVOKED_TOKENS = new Map<string, number>();
const LOGIN_ATTEMPTS = new Map<string, { count: number; resetAt: number }>();
const MAX_LOGIN_ATTEMPTS = 6;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = LOGIN_ATTEMPTS.get(key);
  if (!entry || now > entry.resetAt) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedLogin(key: string) {
  const now = Date.now();
  const entry = LOGIN_ATTEMPTS.get(key);
  if (!entry || now > entry.resetAt) {
    LOGIN_ATTEMPTS.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginAttempts(key: string) {
  LOGIN_ATTEMPTS.delete(key);
}

function signAssociateToken(payload: Omit<AssociateTokenPayload, 'jti' | 'iat'>): string {
  const fullPayload: AssociateTokenPayload = {
    ...payload,
    jti: crypto.randomBytes(16).toString('hex'),
    iat: Date.now(),
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyAssociateToken(authHeader?: string): AssociateTokenPayload | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  if (!verifyTimedEqual(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AssociateTokenPayload;
    if (!payload.exp || Date.now() > payload.exp) return null;
    if (payload.jti && REVOKED_TOKENS.has(payload.jti)) return null;
    if (payload.role !== 'branch_admin') {
      const store = readPortalStore();
      const issuedAt = typeof payload.iat === 'number' ? payload.iat : 0;
      if (store.revokedBeforeAll && issuedAt <= store.revokedBeforeAll) return null;
      const personCutoff = store.revokedBeforeByPerson?.[payload.personId];
      if (personCutoff && issuedAt <= personCutoff) return null;
    }
    return payload;
  } catch {
    return null;
  }
}

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) throw new Error('Unable to load Firebase verification certificates.');
  const certs = (await resp.json()) as Record<string, string>;
  cachedGoogleCerts = { certs, expiresAt: Date.now() + 1000 * 60 * 60 };
  return certs;
}

async function verifyFirebaseOfficerIdToken(
  authHeader?: string,
  requireBootstrapAdmin = false
): Promise<{ email: string; uid: string } | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const segments = token.split('.');
  if (segments.length !== 3) return null;
  try {
    const [hdrB64, payB64, sigB64] = segments;
    const header = JSON.parse(Buffer.from(hdrB64, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(payB64, 'base64url').toString('utf8'));
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= nowSec) return null;
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (!payload.email_verified || typeof payload.email !== 'string') return null;
    if (requireBootstrapAdmin && payload.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
      return null;
    }

    const certs = await getGooglePublicCerts();
    const pem = certs[header.kid];
    if (!pem) return null;
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${hdrB64}.${payB64}`);
    verifier.end();
    const valid = verifier.verify(pem, Buffer.from(sigB64, 'base64url'));
    return valid ? { email: String(payload.email), uid: String(payload.sub || '') } : null;
  } catch {
    return null;
  }
}

async function verifyFirebaseAdminIdToken(authHeader?: string): Promise<string | null> {
  const verified = await verifyFirebaseOfficerIdToken(authHeader, true);
  return verified ? verified.email : null;
}

async function verifyBranchAdminRequest(req: Request): Promise<boolean> {
  const adminToken = verifyAssociateToken(req.headers['x-admin-token'] as string | undefined);
  if (adminToken?.role === 'branch_admin') return true;
  const localToken = verifyAssociateToken(req.headers.authorization);
  if (localToken?.role === 'branch_admin') return true;
  const fbAdmin = await verifyFirebaseAdminIdToken(req.headers.authorization);
  return Boolean(fbAdmin);
}

async function verifyBranchOfficerOrAdminRequest(req: Request): Promise<boolean> {
  if (await verifyBranchAdminRequest(req)) return true;
  const officer = await verifyFirebaseOfficerIdToken(req.headers.authorization, false);
  return Boolean(officer);
}

// ---------- Multi-Channel OTP Engine Helpers ----------
type OtpChannel = 'email' | 'sms' | 'whatsapp';
type OtpPurpose = 'associate_login' | 'associate_reset' | 'admin_login' | 'admin_reset';

interface OtpChallengeRecord {
  challengeId: string;
  purpose: OtpPurpose;
  targetKey: string;
  empanelmentCode: string;
  personId: string;
  name: string;
  category: string;
  channel: OtpChannel;
  maskedDestination: string;
  salt: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  maxAttempts: number;
  used: boolean;
  deliveryStatus: 'Delivered' | 'Preview_Relay';
  deliveryProvider: string;
  createdAt: string;
}

interface OtpAuditEntry {
  id: string;
  createdAt: string;
  purpose: OtpPurpose;
  targetKey: string;
  channel: OtpChannel;
  maskedDestination: string;
  deliveryStatus: 'Delivered' | 'Preview_Relay' | 'Failed';
  deliveryProvider: string;
  diagnostic: string;
}

const OTP_CHALLENGES = new Map<string, OtpChallengeRecord>();
const OTP_COOLDOWNS = new Map<string, number>();
const OTP_SEND_RATE = new Map<string, { count: number; resetAt: number }>();
const OTP_AUDIT_LOG: OtpAuditEntry[] = [];
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_SENDS_WINDOW = 6;
const OTP_WINDOW_MS = 15 * 60 * 1000;

function maskEmail(email: string): string {
  const clean = email.trim();
  const at = clean.indexOf('@');
  if (at <= 0) return '***';
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}${'*'.repeat(Math.max(2, local.length - head.length))}@${domain}`;
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '******';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function isPlaceholderContact(val: string): boolean {
  const lower = val.trim().toLowerCase();
  if (!lower) return true;
  if (lower.includes('xxxx') || lower.includes('000000')) return true;
  if (/@example\.(in|com|org|net)$/i.test(lower)) return true;
  return false;
}

function isValidEmail(val: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val.trim());
}

function normalizePhone(val: string): string {
  const trimmed = val.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10 && !hasPlus) return `+91${digits}`;
  if (digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  return '';
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const ipVer = net.isIP(h);
  if (ipVer === 4) {
    const parts = h.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  } else if (ipVer === 6) {
    if (h === '::1' || h === '::' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

function isSafeHttpsWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (isPrivateOrLocalHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function getOtpGatewayConfig() {
  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  const smsUrl = (process.env.SMS_WEBHOOK_URL || '').trim();
  const waUrl = (process.env.WHATSAPP_WEBHOOK_URL || '').trim();

  const smtpConfigured = Boolean(smtpHost && smtpUser && smtpPass);
  const smsWebhookConfigured = Boolean(smsUrl && isSafeHttpsWebhookUrl(smsUrl));
  const whatsappWebhookConfigured = Boolean(waUrl && isSafeHttpsWebhookUrl(waUrl));

  const anyLive = smtpConfigured || smsWebhookConfigured || whatsappWebhookConfigured;
  const allLive = smtpConfigured && (smsWebhookConfigured || whatsappWebhookConfigured);

  return {
    smtpConfigured,
    smsWebhookConfigured,
    whatsappWebhookConfigured,
    mode: allLive ? ('live' as const) : anyLive ? ('hybrid' as const) : ('preview_relay' as const),
    bootstrapAdminEmailMasked: maskEmail(process.env.BRANCH_ADMIN_EMAIL || BOOTSTRAP_ADMIN_EMAIL),
  };
}

function pushOtpAudit(entry: Omit<OtpAuditEntry, 'id' | 'createdAt'>) {
  OTP_AUDIT_LOG.unshift({
    ...entry,
    id: `otpa_${crypto.randomBytes(6).toString('hex')}`,
    createdAt: new Date().toISOString(),
  });
  if (OTP_AUDIT_LOG.length > 50) OTP_AUDIT_LOG.length = 50;
}

async function dispatchOtpViaChannel(params: {
  channel: OtpChannel;
  destination: string;
  code: string;
  purpose: OtpPurpose;
  recipientName: string;
}): Promise<{
  deliveryStatus: 'Delivered' | 'Preview_Relay';
  deliveryProvider: string;
  deliveryDiagnostic: string;
}> {
  const { channel, destination, code, purpose, recipientName } = params;
  const isProd = process.env.NODE_ENV === 'production';
  const purposeLabel =
    purpose === 'admin_login'
      ? 'Branch Admin Sign-In'
      : purpose === 'admin_reset'
      ? 'Branch Admin Passcode Recovery'
      : purpose === 'associate_reset'
      ? 'Associate Portal Passcode Reset'
      : 'Associate Portal Sign-In';

  if (channel === 'email') {
    const smtpHost = (process.env.SMTP_HOST || '').trim();
    const smtpPort = Number(process.env.SMTP_PORT || 587);
    const smtpSecure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || smtpPort === 465;
    const smtpUser = (process.env.SMTP_USER || '').trim();
    const smtpPass = (process.env.SMTP_PASS || '').trim();
    const smtpFrom = (process.env.SMTP_FROM || smtpUser || 'noreply@aegis-recovery.local').trim();

    if (smtpHost && smtpUser && smtpPass && !isPlaceholderContact(destination)) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpSecure,
          auth: { user: smtpUser, pass: smtpPass },
          connectionTimeout: 8000,
          greetingTimeout: 8000,
        });
        await transporter.sendMail({
          from: smtpFrom,
          to: destination,
          subject: `[Saundatti Branch 00691] OTP ${code} for ${purposeLabel}`,
          text: `Dear ${recipientName},\n\nYour one-time verification code for ${purposeLabel} on Aegis Credit Recovery is: ${code}\n\nThis code is valid for 5 minutes. Do not share this OTP with anyone.\n\n- Saundatti Branch [00691], RO Belagavi`,
          html: `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:8px;">
            <div style="font-size:12px;color:#64748b;">Aegis Credit Recovery · Saundatti Branch [00691]</div>
            <h2 style="margin:8px 0 12px;color:#0f172a;font-size:18px;">${purposeLabel} Verification</h2>
            <p style="font-size:14px;color:#334155;">Dear ${recipientName.replace(/[<>&]/g, '')},</p>
            <p style="font-size:14px;color:#334155;">Use the one-time password below to complete verification:</p>
            <div style="margin:16px 0;padding:14px 18px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;font-family:monospace;font-size:26px;font-weight:700;letter-spacing:6px;text-align:center;color:#0f172a;">${code}</div>
            <p style="font-size:12px;color:#64748b;">Expires in 5 minutes. Never share this code with anyone.</p>
          </div>`,
        });
        return {
          deliveryStatus: 'Delivered',
          deliveryProvider: `SMTP (${smtpHost})`,
          deliveryDiagnostic: `Verification email delivered to ${maskEmail(destination)} via SMTP.`,
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'SMTP connection failed.';
        console.warn('OTP SMTP dispatch fallback:', errMsg);
        if (isProd) {
          throw new Error(`Email OTP delivery failed: ${errMsg}`);
        }
        return {
          deliveryStatus: 'Preview_Relay',
          deliveryProvider: 'Branch_Preview_Relay',
          deliveryDiagnostic: `SMTP gateway returned error (${errMsg}). Delivered via Secure Preview Verification Relay instead.`,
        };
      }
    }

    return {
      deliveryStatus: 'Preview_Relay',
      deliveryProvider: 'Branch_Preview_Relay',
      deliveryDiagnostic: isPlaceholderContact(destination)
        ? 'Profile uses placeholder seed email (*.example.in). Enter a real email below or use the Preview Verification Relay code.'
        : 'SMTP gateway secrets (SMTP_HOST, SMTP_USER, SMTP_PASS) are not configured. Delivered via Secure Preview Verification Relay.',
    };
  }

  // SMS or WhatsApp channel via HTTPS webhook
  const webhookUrl =
    channel === 'whatsapp'
      ? (process.env.WHATSAPP_WEBHOOK_URL || process.env.SMS_WEBHOOK_URL || '').trim()
      : (process.env.SMS_WEBHOOK_URL || '').trim();
  const webhookToken =
    channel === 'whatsapp'
      ? (process.env.WHATSAPP_WEBHOOK_TOKEN || process.env.SMS_WEBHOOK_TOKEN || '').trim()
      : (process.env.SMS_WEBHOOK_TOKEN || '').trim();

  if (webhookUrl && isSafeHttpsWebhookUrl(webhookUrl) && !isPlaceholderContact(destination)) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (webhookToken) headers.Authorization = `Bearer ${webhookToken}`;
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          channel,
          to: destination,
          otp: code,
          purpose,
          branchCode: '00691',
          message: `Aegis Recovery [00691]: Your ${purposeLabel} OTP is ${code}. Valid for 5 minutes.`,
        }),
      });
      if (!resp.ok) {
        throw new Error(`Webhook returned HTTP ${resp.status}`);
      }
      return {
        deliveryStatus: 'Delivered',
        deliveryProvider: channel === 'whatsapp' ? 'WhatsApp_HTTPS_Gateway' : 'SMS_HTTPS_Gateway',
        deliveryDiagnostic: `${channel.toUpperCase()} OTP dispatched to ${maskPhone(destination)}.`,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Gateway request failed.';
      console.warn(`OTP ${channel} webhook fallback:`, errMsg);
      if (isProd) {
        throw new Error(`${channel.toUpperCase()} OTP delivery failed: ${errMsg}`);
      }
      return {
        deliveryStatus: 'Preview_Relay',
        deliveryProvider: 'Branch_Preview_Relay',
        deliveryDiagnostic: `${channel.toUpperCase()} gateway error (${errMsg}). Delivered via Secure Preview Verification Relay.`,
      };
    }
  }

  return {
    deliveryStatus: 'Preview_Relay',
    deliveryProvider: 'Branch_Preview_Relay',
    deliveryDiagnostic:
      webhookUrl && !isSafeHttpsWebhookUrl(webhookUrl)
        ? 'Configured webhook URL must be a public HTTPS URL. Active Preview Verification Relay.'
        : `${channel.toUpperCase()} webhook secret not configured. Delivered via Secure Preview Verification Relay.`,
  };
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sanitizeStr(val: unknown, maxLen = 500): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function sanitizeNum(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Empanelled Associate & Employee Portal Auth Status
  app.get('/api/associate/status', (req: Request, res: Response) => {
    const code = sanitizeStr(req.query.code, 64).toUpperCase();
    if (!code) {
      return res.status(400).json({ error: 'Empanelment code is required.' });
    }
    const envPasscode = (process.env.ASSOCIATE_PORTAL_PASSCODE || '').trim();
    const store = readPortalStore();
    return res.json({
      code,
      envPasscodeConfigured: envPasscode.length > 0,
      hasPasscode: envPasscode.length > 0 || Boolean(store.passcodes[code]),
    });
  });

  // First-Run Associate Passcode Claim (locks automatically once claimed or env set)
  app.post('/api/associate/claim-passcode', (req: Request, res: Response) => {
    const code = sanitizeStr(req.body?.empanelmentCode, 64).toUpperCase();
    const personId = sanitizeStr(req.body?.personId, 128);
    const name = sanitizeStr(req.body?.name, 140) || code;
    const rawCategory = sanitizeStr(req.body?.category, 40);
    const category = (VALID_CATEGORIES as readonly string[]).includes(rawCategory)
      ? rawCategory
      : 'Employee';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';

    if (!code || !personId) {
      return res.status(400).json({ error: 'Empanelment code and person ID are required.' });
    }
    if (passcode.length < 6 || passcode.length > 64) {
      return res.status(400).json({ error: 'Passcode must be between 6 and 64 characters.' });
    }

    const envPasscode = (process.env.ASSOCIATE_PORTAL_PASSCODE || '').trim();
    const store = readPortalStore();
    if (envPasscode.length > 0 || store.passcodes[code]) {
      return res.status(409).json({ error: 'Passcode is already configured for this empanelment code. Please sign in.' });
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscode(passcode, salt);
    store.passcodes[code] = { salt, hash, claimedAt: new Date().toISOString(), category };
    writePortalStore(store);

    const expiresAt = Date.now() + 1000 * 60 * 60 * 12;
    const token = signAssociateToken({
      role: 'associate',
      personId,
      empanelmentCode: code,
      name,
      category,
      exp: expiresAt,
    });
    return res.json({ token, personId, empanelmentCode: code, name, category, expiresAt });
  });

  // Associate / Employee Login (rate-limited, timing-safe, role-scoped)
  app.post('/api/associate/login', (req: Request, res: Response) => {
    const code = sanitizeStr(req.body?.empanelmentCode, 64).toUpperCase();
    const personId = sanitizeStr(req.body?.personId, 128);
    const name = sanitizeStr(req.body?.name, 140) || code;
    const rawCategory = sanitizeStr(req.body?.category, 40);
    const category = (VALID_CATEGORIES as readonly string[]).includes(rawCategory)
      ? rawCategory
      : 'Employee';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';

    if (!code || !personId || !passcode) {
      return res.status(400).json({ error: 'Empanelment code, profile, and passcode are required.' });
    }

    const rateKey = `${req.ip || 'local'}:${code}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      return res.status(429).json({
        error: `Too many failed sign-in attempts. Retry in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`,
      });
    }

    const envPasscode = (process.env.ASSOCIATE_PORTAL_PASSCODE || '').trim();
    const store = readPortalStore();
    let valid = false;
    let resolvedCategory = category;

    if (envPasscode.length > 0) {
      valid = verifyTimedEqual(passcode, envPasscode);
    } else if (store.passcodes[code]) {
      const record = store.passcodes[code];
      const derived = hashPasscode(passcode, record.salt);
      valid = crypto.timingSafeEqual(Buffer.from(derived, 'hex'), Buffer.from(record.hash, 'hex'));
      if (record.category && (VALID_CATEGORIES as readonly string[]).includes(record.category)) {
        resolvedCategory = record.category;
      } else if (valid) {
        record.category = category;
        writePortalStore(store);
      }
    } else {
      return res.status(404).json({ error: 'Passcode not claimed yet for this empanelment code.' });
    }

    if (!valid) {
      recordFailedLogin(rateKey);
      return res.status(401).json({ error: 'Invalid portal passcode.' });
    }

    clearLoginAttempts(rateKey);
    const expiresAt = Date.now() + 1000 * 60 * 60 * 12;
    const token = signAssociateToken({
      role: 'associate',
      personId,
      empanelmentCode: code,
      name,
      category: resolvedCategory,
      exp: expiresAt,
    });
    return res.json({
      token,
      personId,
      empanelmentCode: code,
      name,
      category: resolvedCategory,
      expiresAt,
    });
  });

  // Revoke Associate Session Token on Logout
  app.post('/api/associate/logout', (req: Request, res: Response) => {
    const session = verifyAssociateToken(req.headers.authorization);
    if (session?.jti) {
      REVOKED_TOKENS.set(session.jti, session.exp);
      const now = Date.now();
      for (const [k, exp] of REVOKED_TOKENS.entries()) {
        if (now > exp) REVOKED_TOKENS.delete(k);
      }
    }
    return res.json({ ok: true });
  });

  // Verify Associate Bearer Session & fetch task updates
  app.get('/api/associate/session', (req: Request, res: Response) => {
    const session = verifyAssociateToken(req.headers.authorization);
    if (!session || session.role === 'branch_admin') {
      return res.status(401).json({ error: 'Unauthorized or expired associate session.' });
    }
    const store = readPortalStore();
    const myUpdates = Object.values(store.taskUpdates).filter(
      (u) => u.personId === session.personId || u.empanelmentCode === session.empanelmentCode
    );
    return res.json({ session, updates: myUpdates });
  });

  // Associate / Employee Task Progress & Expense Update (enforces role-specific task access)
  app.post('/api/associate/update-task', (req: Request, res: Response) => {
    const session = verifyAssociateToken(req.headers.authorization);
    if (!session || session.role === 'branch_admin') {
      return res.status(401).json({ error: 'Unauthorized associate session.' });
    }
    const chargeId = sanitizeStr(req.body?.chargeId, 128);
    const accountNo = sanitizeStr(req.body?.accountNo, 40);
    const taskType = sanitizeStr(req.body?.taskType, 40);
    const workStatus = req.body?.workStatus;
    if (!chargeId || !accountNo || !['Assigned', 'In_Progress', 'Completed', 'Closed'].includes(workStatus)) {
      return res.status(400).json({ error: 'Invalid chargeId, accountNo, or workStatus.' });
    }

    const allowedTasks = ROLE_ALLOWED_TASKS[session.category] ?? ['Recovery_FollowUp'];
    if (taskType && !allowedTasks.includes(taskType)) {
      return res.status(403).json({
        error: `Role ${session.category.replace(/_/g, ' ')} is not authorized to update ${taskType.replace(/_/g, ' ')} assignments.`,
      });
    }

    const store = readPortalStore();
    const existing = store.taskUpdates[chargeId];
    if (existing && existing.personId !== session.personId) {
      return res.status(403).json({ error: 'Cannot modify a task assigned to another member.' });
    }

    const updateEntry = {
      chargeId,
      personId: session.personId,
      empanelmentCode: session.empanelmentCode,
      accountNo,
      ...(taskType ? { taskType } : {}),
      workStatus,
      ...(req.body?.additionalCharges !== undefined
        ? { additionalCharges: Math.max(0, sanitizeNum(req.body.additionalCharges)) }
        : {}),
      ...(typeof req.body?.notes === 'string' ? { notes: sanitizeStr(req.body.notes, 600) } : {}),
      ...(typeof req.body?.seizureStatus === 'string'
        ? { seizureStatus: sanitizeStr(req.body.seizureStatus, 60) }
        : {}),
      ...(typeof req.body?.noticeId === 'string' ? { noticeId: sanitizeStr(req.body.noticeId, 128) } : {}),
      ...(typeof req.body?.noticeStatus === 'string'
        ? { noticeStatus: sanitizeStr(req.body.noticeStatus, 40) }
        : {}),
      ...(typeof req.body?.deliveryStatus === 'string'
        ? { deliveryStatus: sanitizeStr(req.body.deliveryStatus, 40) }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    store.taskUpdates[chargeId] = updateEntry;
    writePortalStore(store);

    return res.json({ ok: true, update: updateEntry });
  });

  // Branch Admin Security & Associate Credential Provisioning
  app.get('/api/admin/auth-status', (_req: Request, res: Response) => {
    const envAdmin = (process.env.BRANCH_ADMIN_PASSCODE || '').trim();
    const store = readPortalStore();
    const hasAdminPasscode = envAdmin.length > 0 || Boolean(store.adminPasscode);
    return res.json({
      hasAdminPasscode,
      envConfigured: envAdmin.length > 0,
      gateway: getOtpGatewayConfig(),
    });
  });

  app.get('/api/admin/session', async (req: Request, res: Response) => {
    const ok = await verifyBranchAdminRequest(req);
    if (!ok) {
      return res.status(401).json({ error: 'Branch Admin session expired or unauthorized.' });
    }
    return res.json({ authenticated: true, role: 'branch_admin' });
  });

  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const header = (req.headers['x-admin-token'] as string | undefined) || req.headers.authorization;
    const session = verifyAssociateToken(header);
    if (session?.jti) {
      REVOKED_TOKENS.set(session.jti, session.exp);
      const now = Date.now();
      for (const [k, exp] of REVOKED_TOKENS.entries()) {
        if (now > exp) REVOKED_TOKENS.delete(k);
      }
    }
    return res.json({ ok: true });
  });

  app.post('/api/admin/claim-passcode', (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 64) {
      return res.status(400).json({ error: 'Admin passcode must be between 8 and 64 characters.' });
    }
    const envAdmin = (process.env.BRANCH_ADMIN_PASSCODE || '').trim();
    const store = readPortalStore();
    if (envAdmin.length > 0 || store.adminPasscode) {
      return res.status(409).json({ error: 'Branch Admin passcode is already configured. Please sign in.' });
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscode(passcode, salt);
    store.adminPasscode = { salt, hash, claimedAt: new Date().toISOString() };
    writePortalStore(store);

    const expiresAt = Date.now() + 1000 * 60 * 60 * 8;
    const token = signAssociateToken({
      role: 'branch_admin',
      personId: 'branch_admin',
      empanelmentCode: 'ADMIN-00691',
      name: 'Saundatti Branch Admin',
      category: 'Employee',
      exp: expiresAt,
    });
    return res.json({ token, expiresAt });
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode) {
      return res.status(400).json({ error: 'Admin passcode is required.' });
    }
    const rateKey = `${req.ip || 'local'}:ADMIN-00691`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      return res.status(429).json({
        error: `Too many failed admin attempts. Retry in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`,
      });
    }
    const envAdmin = (process.env.BRANCH_ADMIN_PASSCODE || '').trim();
    const store = readPortalStore();
    let valid = false;
    if (envAdmin.length > 0) {
      valid = verifyTimedEqual(passcode, envAdmin);
    } else if (store.adminPasscode) {
      const derived = hashPasscode(passcode, store.adminPasscode.salt);
      valid = crypto.timingSafeEqual(
        Buffer.from(derived, 'hex'),
        Buffer.from(store.adminPasscode.hash, 'hex')
      );
    } else {
      return res.status(404).json({ error: 'Branch Admin passcode not initialized yet.' });
    }
    if (!valid) {
      recordFailedLogin(rateKey);
      return res.status(401).json({ error: 'Invalid Branch Admin passcode.' });
    }
    clearLoginAttempts(rateKey);
    const expiresAt = Date.now() + 1000 * 60 * 60 * 8;
    const token = signAssociateToken({
      role: 'branch_admin',
      personId: 'branch_admin',
      empanelmentCode: 'ADMIN-00691',
      name: 'Saundatti Branch Admin',
      category: 'Employee',
      exp: expiresAt,
    });
    return res.json({ token, expiresAt });
  });

  app.get('/api/admin/associate-status', (_req: Request, res: Response) => {
    const store = readPortalStore();
    const statuses: Record<
      string,
      {
        hasPasscode: boolean;
        claimedAt?: string;
        category?: string;
      }
    > = {};
    Object.entries(store.passcodes).forEach(([code, rec]) => {
      statuses[code] = {
        hasPasscode: true,
        claimedAt: rec.claimedAt,
        category: rec.category,
      };
    });
    return res.json({ statuses });
  });

  app.post('/api/admin/reset-passcode', async (req: Request, res: Response) => {
    const isAdmin = await verifyBranchAdminRequest(req);
    if (!isAdmin) {
      return res.status(403).json({
        error: 'Branch Admin authentication required (sign in with Branch Admin credentials or Google Admin account).',
      });
    }
    const code = sanitizeStr(req.body?.empanelmentCode, 64).toUpperCase();
    const rawCategory = sanitizeStr(req.body?.category, 40);
    const category = (VALID_CATEGORIES as readonly string[]).includes(rawCategory)
      ? rawCategory
      : undefined;
    const resetToUnclaimed = Boolean(req.body?.resetToUnclaimed);
    const newPasscode = typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';

    if (!code) {
      return res.status(400).json({ error: 'Empanelment code is required.' });
    }

    const store = readPortalStore();
    if (resetToUnclaimed) {
      delete store.passcodes[code];
      writePortalStore(store);
      return res.json({ ok: true, code, hasPasscode: false });
    }

    if (newPasscode.length < 6 || newPasscode.length > 64) {
      return res.status(400).json({ error: 'New passcode must be between 6 and 64 characters.' });
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscode(newPasscode, salt);
    const claimedAt = new Date().toISOString();
    store.passcodes[code] = { salt, hash, claimedAt, ...(category ? { category } : {}) };
    writePortalStore(store);
    return res.json({ ok: true, code, hasPasscode: true, claimedAt });
  });

  app.post('/api/admin/reset-user-id', async (req: Request, res: Response) => {
    const isAdmin = await verifyBranchAdminRequest(req);
    if (!isAdmin) {
      return res.status(403).json({
        error: 'Branch Admin authentication required to reset User IDs.',
      });
    }

    const isValidCode = (c: string) => /^[A-Z0-9_-]{3,40}$/.test(c);
    const mode = req.body?.mode === 'bulk' ? 'bulk' : 'single';
    const clearCredentials = req.body?.clearCredentials !== false;
    const store = readPortalStore();
    const now = Date.now();

    const purgeOtpAndRate = (codesToPurge: Set<string>) => {
      for (const [cid, ch] of OTP_CHALLENGES.entries()) {
        if (codesToPurge.has(ch.empanelmentCode) || codesToPurge.has(ch.targetKey)) {
          OTP_CHALLENGES.delete(cid);
        }
      }
      for (const key of OTP_COOLDOWNS.keys()) {
        if (Array.from(codesToPurge).some((c) => key.includes(`:${c}:`))) {
          OTP_COOLDOWNS.delete(key);
        }
      }
      for (const key of OTP_SEND_RATE.keys()) {
        if (Array.from(codesToPurge).some((c) => key.endsWith(`:${c}`))) {
          OTP_SEND_RATE.delete(key);
        }
      }
      for (const key of LOGIN_ATTEMPTS.keys()) {
        if (Array.from(codesToPurge).some((c) => key.endsWith(`:${c}`))) {
          LOGIN_ATTEMPTS.delete(key);
        }
      }
    };

    if (mode === 'bulk') {
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0 || rawItems.length > 200) {
        return res.status(400).json({ error: 'Provide between 1 and 200 member ID mappings for bulk reset.' });
      }
      const validated: { personId: string; oldCode: string; newCode: string }[] = [];
      const seenNewCodes = new Set<string>();
      for (const entry of rawItems) {
        const personId = sanitizeStr(entry?.personId, 128);
        const oldCode = sanitizeStr(entry?.oldEmpanelmentCode, 64).toUpperCase();
        const newCode = sanitizeStr(entry?.newEmpanelmentCode, 64).toUpperCase();
        if (!personId || !oldCode || !isValidCode(newCode)) {
          return res.status(400).json({
            error: `Invalid User ID mapping (${newCode || 'blank'}). Use 3-40 uppercase letters, digits, hyphens, or underscores.`,
          });
        }
        if (seenNewCodes.has(newCode)) {
          return res.status(409).json({ error: `Duplicate target User ID detected in batch: ${newCode}` });
        }
        seenNewCodes.add(newCode);
        validated.push({ personId, oldCode, newCode });
      }

      const oldToNew = new Map(validated.map((v) => [v.oldCode, v.newCode]));
      const personToNew = new Map(validated.map((v) => [v.personId, v.newCode]));
      const nextPasscodes: AssociatePortalStore['passcodes'] = {};
      if (!clearCredentials) {
        Object.entries(store.passcodes).forEach(([code, rec]) => {
          const mapped = oldToNew.get(code) ?? code;
          nextPasscodes[mapped] = rec;
        });
      }
      store.passcodes = nextPasscodes;

      Object.values(store.taskUpdates).forEach((tu) => {
        const nextCode = personToNew.get(tu.personId) || oldToNew.get(tu.empanelmentCode);
        if (nextCode) tu.empanelmentCode = nextCode;
      });

      store.revokedBeforeAll = now;
      store.revokedBeforeByPerson = {};
      writePortalStore(store);

      const purgeSet = new Set<string>();
      validated.forEach((v) => {
        purgeSet.add(v.oldCode);
        purgeSet.add(v.newCode);
      });
      purgeOtpAndRate(purgeSet);

      return res.json({
        ok: true,
        mode: 'bulk',
        count: validated.length,
        credentialsCleared: clearCredentials,
        sessionsRevokedAt: now,
      });
    }

    const personId = sanitizeStr(req.body?.personId, 128);
    const oldCode = sanitizeStr(req.body?.oldEmpanelmentCode, 64).toUpperCase();
    const newCode = sanitizeStr(req.body?.newEmpanelmentCode, 64).toUpperCase();

    if (!personId || !oldCode || !isValidCode(newCode)) {
      return res.status(400).json({
        error: 'Valid personId, old User ID, and new User ID (3-40 A-Z, 0-9, -, _) are required.',
      });
    }

    if (newCode !== oldCode && store.passcodes[newCode]) {
      return res.status(409).json({
        error: `User ID ${newCode} already has active portal credentials assigned to another profile.`,
      });
    }

    const existingPasscode = store.passcodes[oldCode];
    delete store.passcodes[oldCode];
    if (!clearCredentials && existingPasscode) {
      store.passcodes[newCode] = existingPasscode;
    }

    Object.values(store.taskUpdates).forEach((tu) => {
      if (tu.personId === personId || tu.empanelmentCode === oldCode) {
        tu.empanelmentCode = newCode;
      }
    });

    store.revokedBeforeByPerson = {
      ...(store.revokedBeforeByPerson ?? {}),
      [personId]: now,
    };
    writePortalStore(store);
    purgeOtpAndRate(new Set([oldCode, newCode]));

    return res.json({
      ok: true,
      mode: 'single',
      personId,
      oldEmpanelmentCode: oldCode,
      newEmpanelmentCode: newCode,
      credentialsCleared: clearCredentials,
      hasPasscode: Boolean(store.passcodes[newCode]),
      sessionsRevokedAt: now,
    });
  });

  // ---------- OTP Delivery & Verification Endpoints ----------
  app.get('/api/auth/otp/gateway-status', (_req: Request, res: Response) => {
    return res.json(getOtpGatewayConfig());
  });

  app.get('/api/admin/otp-audit', async (req: Request, res: Response) => {
    const isAdmin = await verifyBranchAdminRequest(req);
    if (!isAdmin) {
      return res.status(403).json({ error: 'Branch Admin authorization required.' });
    }
    return res.json({ logs: OTP_AUDIT_LOG.slice(0, 25), gateway: getOtpGatewayConfig() });
  });

  app.post('/api/auth/otp/send', async (req: Request, res: Response) => {
    const purpose = req.body?.purpose as OtpPurpose;
    const channel = req.body?.channel as OtpChannel;
    if (!['associate_login', 'associate_reset', 'admin_login', 'admin_reset'].includes(purpose)) {
      return res.status(400).json({ error: 'Invalid OTP purpose.' });
    }
    if (!['email', 'sms', 'whatsapp'].includes(channel)) {
      return res.status(400).json({ error: 'Invalid OTP delivery channel. Choose Email, SMS, or WhatsApp.' });
    }

    const isAdminPurpose = purpose === 'admin_login' || purpose === 'admin_reset';
    const empanelmentCode = isAdminPurpose
      ? 'ADMIN-00691'
      : sanitizeStr(req.body?.empanelmentCode, 64).toUpperCase();
    const personId = isAdminPurpose ? 'branch_admin' : sanitizeStr(req.body?.personId, 128);
    const name = isAdminPurpose
      ? 'Saundatti Branch Admin'
      : sanitizeStr(req.body?.name, 140) || empanelmentCode;
    const rawCategory = sanitizeStr(req.body?.category, 40);
    const category = (VALID_CATEGORIES as readonly string[]).includes(rawCategory)
      ? rawCategory
      : 'Employee';

    if (!isAdminPurpose && (!empanelmentCode || !personId)) {
      return res.status(400).json({ error: 'Select a profile or enter a valid Empanelment Code first.' });
    }

    const targetKey = isAdminPurpose ? 'ADMIN-00691' : empanelmentCode;
    const now = Date.now();
    const cooldownKey = `${req.ip || 'local'}:${targetKey}:${channel}`;
    const cooldownUntil = OTP_COOLDOWNS.get(cooldownKey) || 0;
    if (now < cooldownUntil) {
      const waitSec = Math.max(1, Math.ceil((cooldownUntil - now) / 1000));
      return res.status(429).json({
        error: `Please wait ${waitSec}s before requesting another OTP on ${channel.toUpperCase()}.`,
        retryAfterSec: waitSec,
      });
    }

    const rateKey = `${req.ip || 'local'}:${targetKey}`;
    const rateEntry = OTP_SEND_RATE.get(rateKey);
    if (rateEntry && now <= rateEntry.resetAt && rateEntry.count >= OTP_MAX_SENDS_WINDOW) {
      const waitMin = Math.max(1, Math.ceil((rateEntry.resetAt - now) / 60000));
      return res.status(429).json({
        error: `Too many OTP requests for ${targetKey}. Please retry after ${waitMin} minute(s).`,
      });
    }

    const customDestination = sanitizeStr(req.body?.customDestination, 160);
    const registeredEmail = sanitizeStr(req.body?.registeredEmail, 160);
    const registeredPhone = sanitizeStr(req.body?.registeredPhone, 40);

    let destination = '';
    let maskedDestination = '';

    if (channel === 'email') {
      const baseEmail = isAdminPurpose
        ? (process.env.BRANCH_ADMIN_EMAIL || BOOTSTRAP_ADMIN_EMAIL).trim()
        : registeredEmail;
      if (isAdminPurpose) {
        if (
          customDestination &&
          isValidEmail(customDestination) &&
          customDestination.toLowerCase() !== baseEmail.toLowerCase()
        ) {
          return res.status(403).json({
            error: `Branch Admin OTP can only be sent to the authorized Bootstrap Admin email (${maskEmail(baseEmail)}).`,
          });
        }
        destination = baseEmail;
      } else {
        if (customDestination) {
          if (!isValidEmail(customDestination)) {
            return res.status(400).json({ error: 'Enter a valid email address for OTP delivery.' });
          }
          if (
            process.env.NODE_ENV === 'production' &&
            baseEmail &&
            !isPlaceholderContact(baseEmail) &&
            customDestination.toLowerCase() !== baseEmail.toLowerCase()
          ) {
            return res.status(403).json({
              error: `Destination email must match registered email (${maskEmail(baseEmail)}).`,
            });
          }
          destination = customDestination;
        } else {
          destination = baseEmail;
        }
      }
      if (!destination || !isValidEmail(destination)) {
        return res.status(400).json({
          error: 'No valid email address is registered for this profile. Enter a delivery email or switch to SMS.',
        });
      }
      maskedDestination = maskEmail(destination);
    } else {
      const basePhone = isAdminPurpose
        ? (process.env.BRANCH_ADMIN_PHONE || '').trim()
        : registeredPhone;
      const rawTargetPhone = customDestination || basePhone;
      const normalized = normalizePhone(rawTargetPhone);
      if (!normalized) {
        return res.status(400).json({
          error: isAdminPurpose
            ? 'No Branch Admin mobile number configured (BRANCH_ADMIN_PHONE). Enter a valid 10-digit mobile number or use Email OTP.'
            : 'No valid 10-digit mobile number found for this profile. Enter a mobile number or use Email OTP.',
        });
      }
      if (
        process.env.NODE_ENV === 'production' &&
        basePhone &&
        !isPlaceholderContact(basePhone) &&
        normalizePhone(basePhone) !== normalized
      ) {
        return res.status(403).json({
          error: `Mobile number must match registered phone (${maskPhone(basePhone)}).`,
        });
      }
      destination = normalized;
      maskedDestination = maskPhone(normalized);
    }

    // Purge expired challenges before creating new one
    for (const [cid, rec] of OTP_CHALLENGES.entries()) {
      if (now > rec.expiresAt || rec.used) OTP_CHALLENGES.delete(cid);
    }

    const code = crypto.randomInt(100000, 1000000).toString();
    const salt = crypto.randomBytes(16).toString('hex');
    const codeHash = hashPasscode(code, salt);
    const challengeId = `otp_${crypto.randomBytes(12).toString('hex')}`;
    const expiresAt = now + OTP_TTL_MS;

    try {
      const dispatchRes = await dispatchOtpViaChannel({
        channel,
        destination,
        code,
        purpose,
        recipientName: name,
      });

      OTP_CHALLENGES.set(challengeId, {
        challengeId,
        purpose,
        targetKey,
        empanelmentCode,
        personId,
        name,
        category,
        channel,
        maskedDestination,
        salt,
        codeHash,
        expiresAt,
        attempts: 0,
        maxAttempts: 5,
        used: false,
        deliveryStatus: dispatchRes.deliveryStatus,
        deliveryProvider: dispatchRes.deliveryProvider,
        createdAt: new Date().toISOString(),
      });

      OTP_COOLDOWNS.set(cooldownKey, now + OTP_COOLDOWN_MS);
      if (!rateEntry || now > rateEntry.resetAt) {
        OTP_SEND_RATE.set(rateKey, { count: 1, resetAt: now + OTP_WINDOW_MS });
      } else {
        rateEntry.count += 1;
      }

      pushOtpAudit({
        purpose,
        targetKey,
        channel,
        maskedDestination,
        deliveryStatus: dispatchRes.deliveryStatus,
        deliveryProvider: dispatchRes.deliveryProvider,
        diagnostic: dispatchRes.deliveryDiagnostic,
      });

      const includePreviewOtp =
        dispatchRes.deliveryStatus === 'Preview_Relay' && process.env.NODE_ENV !== 'production';

      return res.json({
        challengeId,
        purpose,
        channel,
        maskedDestination,
        expiresAt,
        retryAfterSec: Math.ceil(OTP_COOLDOWN_MS / 1000),
        deliveryStatus: dispatchRes.deliveryStatus,
        deliveryProvider: dispatchRes.deliveryProvider,
        deliveryDiagnostic: dispatchRes.deliveryDiagnostic,
        ...(includePreviewOtp ? { previewOtp: code } : {}),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to send OTP.';
      pushOtpAudit({
        purpose,
        targetKey,
        channel,
        maskedDestination,
        deliveryStatus: 'Failed',
        deliveryProvider: channel.toUpperCase(),
        diagnostic: msg,
      });
      return res.status(502).json({ error: msg });
    }
  });

  app.post('/api/auth/otp/verify', (req: Request, res: Response) => {
    const challengeId = sanitizeStr(req.body?.challengeId, 80);
    const otp = sanitizeStr(req.body?.otp, 12).replace(/\s+/g, '');
    const newPasscode = typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';

    if (!challengeId || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ error: 'Enter a valid 6-digit OTP verification code.' });
    }

    const challenge = OTP_CHALLENGES.get(challengeId);
    if (!challenge || challenge.used) {
      return res.status(404).json({ error: 'OTP challenge not found or already used. Request a new OTP.' });
    }

    const now = Date.now();
    if (now > challenge.expiresAt) {
      OTP_CHALLENGES.delete(challengeId);
      return res.status(410).json({ error: 'OTP has expired (5-minute limit). Request a new OTP.' });
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      OTP_CHALLENGES.delete(challengeId);
      return res.status(429).json({ error: 'Too many incorrect OTP attempts. Request a new OTP.' });
    }

    const derived = hashPasscode(otp, challenge.salt);
    const match = crypto.timingSafeEqual(
      Buffer.from(derived, 'hex'),
      Buffer.from(challenge.codeHash, 'hex')
    );

    if (!match) {
      challenge.attempts += 1;
      const remaining = Math.max(0, challenge.maxAttempts - challenge.attempts);
      if (remaining === 0) {
        OTP_CHALLENGES.delete(challengeId);
        return res.status(429).json({ error: 'Maximum OTP attempts exceeded. Please request a fresh OTP.' });
      }
      return res.status(401).json({
        error: `Incorrect OTP code. ${remaining} attempt(s) remaining.`,
        attemptsRemaining: remaining,
      });
    }

    // Consume challenge immediately (single-use)
    challenge.used = true;
    OTP_CHALLENGES.delete(challengeId);
    clearLoginAttempts(`${req.ip || 'local'}:${challenge.targetKey}`);

    if (challenge.purpose === 'associate_reset') {
      if (newPasscode.length < 6 || newPasscode.length > 64) {
        return res.status(400).json({ error: 'New associate passcode must be between 6 and 64 characters.' });
      }
      const store = readPortalStore();
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = hashPasscode(newPasscode, salt);
      store.passcodes[challenge.empanelmentCode] = {
        salt,
        hash,
        claimedAt: new Date().toISOString(),
        category: challenge.category,
      };
      writePortalStore(store);
    }

    if (challenge.purpose === 'admin_reset') {
      if (newPasscode.length < 8 || newPasscode.length > 64) {
        return res.status(400).json({ error: 'New Branch Admin passcode must be between 8 and 64 characters.' });
      }
      const envAdmin = (process.env.BRANCH_ADMIN_PASSCODE || '').trim();
      if (envAdmin.length > 0) {
        return res.status(409).json({
          error: 'BRANCH_ADMIN_PASSCODE is managed via environment secret and cannot be overwritten from UI.',
        });
      }
      const store = readPortalStore();
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = hashPasscode(newPasscode, salt);
      store.adminPasscode = { salt, hash, claimedAt: new Date().toISOString() };
      writePortalStore(store);
    }

    const isAdmin = challenge.purpose === 'admin_login' || challenge.purpose === 'admin_reset';
    if (isAdmin) {
      const expiresAt = now + 1000 * 60 * 60 * 8;
      const token = signAssociateToken({
        role: 'branch_admin',
        personId: 'branch_admin',
        empanelmentCode: 'ADMIN-00691',
        name: 'Saundatti Branch Admin',
        category: 'Employee',
        exp: expiresAt,
      });
      return res.json({ ok: true, role: 'branch_admin', token, expiresAt });
    }

    const expiresAt = now + 1000 * 60 * 60 * 12;
    const token = signAssociateToken({
      role: 'associate',
      personId: challenge.personId,
      empanelmentCode: challenge.empanelmentCode,
      name: challenge.name,
      category: challenge.category,
      exp: expiresAt,
    });
    return res.json({
      ok: true,
      role: 'associate',
      token,
      personId: challenge.personId,
      empanelmentCode: challenge.empanelmentCode,
      name: challenge.name,
      category: challenge.category,
      expiresAt,
    });
  });

  // Read synced updates for Branch Dashboard dynamic hydration
  app.get('/api/portal/synced-updates', (_req: Request, res: Response) => {
    const store = readPortalStore();
    return res.json({ updates: Object.values(store.taskUpdates) });
  });

  // Recovery Action Norms & Timelines persistence
  app.get('/api/recovery-norms', (_req: Request, res: Response) => {
    const store = readPortalStore();
    return res.json({ norms: store.recoveryNorms ?? null });
  });

  app.put('/api/recovery-norms', async (req: Request, res: Response) => {
    const authorized = await verifyBranchOfficerOrAdminRequest(req);
    if (!authorized) {
      return res.status(401).json({
        error: 'Sign in as Branch Admin or Branch Officer to sync recovery norms to the server.',
      });
    }
    const norms = req.body?.norms;
    if (!Array.isArray(norms) || norms.length > 60) {
      return res.status(400).json({ error: 'Invalid norms array payload.' });
    }
    const currentStore = readPortalStore();
    if (
      Array.isArray(currentStore.recoveryNorms) &&
      norms.length < currentStore.recoveryNorms.length
    ) {
      const isAdmin = await verifyBranchAdminRequest(req);
      if (!isAdmin) {
        return res.status(403).json({
          error: 'Only Branch Admin can delete recovery norms.',
        });
      }
    }
    const sanitized = norms.map((n: any) => ({
      id: sanitizeStr(n?.id, 80),
      name: sanitizeStr(n?.name, 180),
      portfolioType: n?.portfolioType === 'SMA' ? 'SMA' : 'NPA',
      segmentScope: ['ALL', 'AGRICULTURE', 'MSME', 'RETAIL', 'OTHERS'].includes(n?.segmentScope)
        ? n.segmentScope
        : 'ALL',
      minAmount: Math.max(0, sanitizeNum(n?.minAmount)),
      maxAmount: n?.maxAmount === null || n?.maxAmount === undefined ? null : Math.max(0, sanitizeNum(n.maxAmount)),
      minAgeOrDays: Math.max(0, sanitizeNum(n?.minAgeOrDays)),
      priorityLevel: ['P1_Critical', 'P2_High', 'P3_Standard', 'P4_Monitor'].includes(n?.priorityLevel)
        ? n.priorityLevel
        : 'P3_Standard',
      prescribedAction: sanitizeStr(n?.prescribedAction, 300),
      legalForum: sanitizeStr(n?.legalForum, 120),
      firstFollowUpSlaDays: Math.max(1, Math.min(365, Math.round(sanitizeNum(n?.firstFollowUpSlaDays) || 7))),
      recurringCadence: ['None', 'Daily', 'Weekly', 'Fortnightly'].includes(n?.recurringCadence)
        ? n.recurringCadence
        : 'Weekly',
      recommendedNoticeType: sanitizeStr(n?.recommendedNoticeType, 60) || 'None',
      noticeIssueDeadlineDays: Math.max(1, Math.min(365, Math.round(sanitizeNum(n?.noticeIssueDeadlineDays) || 7))),
      assignmentEscalationDays: Math.max(1, Math.min(365, Math.round(sanitizeNum(n?.assignmentEscalationDays) || 10))),
      defaultAssigneeCategory: sanitizeStr(n?.defaultAssigneeCategory, 60) || 'Employee',
      isActive: Boolean(n?.isActive ?? true),
    }));
    const store = readPortalStore();
    store.recoveryNorms = sanitized;
    writePortalStore(store);
    return res.json({ ok: true, norms: sanitized });
  });

  // AI Route 1: Account-level Recovery Strategy, Legal Forum & Multi-Channel Drafts
  app.post('/api/ai/recommend-action', async (req: Request, res: Response) => {
    try {
      const { portfolioType, account, casework } = req.body ?? {};
      if (portfolioType !== 'NPA' && portfolioType !== 'SMA') {
        return res.status(400).json({ error: 'Invalid portfolioType. Expected NPA or SMA.' });
      }
      if (!account || typeof account !== 'object') {
        return res.status(400).json({ error: 'Missing account payload.' });
      }

      const ai = getAiClient();
      const contextPayload = {
        portfolioType,
        branch: 'Saundatti [00691], Regional Office Belagavi, Circle Office Hubballi',
        accountNo: sanitizeStr(account.accountNo, 40),
        borrowerName: sanitizeStr(account.borrowerName, 160),
        sector: sanitizeStr(account.sector, 80),
        subSector: sanitizeStr(account.subSector, 80),
        product: sanitizeStr(account.product, 120),
        assetClass: sanitizeStr(account.assetClass, 60),
        doubtfulType: sanitizeStr(account.doubtfulType, 20),
        smaCategory: sanitizeStr(account.revisedCategory, 20),
        overdueDays: sanitizeNum(account.revisedOverdueDays),
        npaDate: sanitizeStr(account.npaDate, 32),
        revNpaDate: sanitizeStr(account.revNpaDate, 32),
        bookLiability: sanitizeNum(account.bookLiability || account.liability),
        contractualLiability: sanitizeNum(account.contractualLiability || account.fbExposure),
        overdueAmount: sanitizeNum(account.overdueAmount),
        sanctionAmount: sanitizeNum(account.sanctionAmount || account.limit),
        caSbBalance: sanitizeNum(account.caSbBalance),
        npaReason: sanitizeStr(account.npaReason || account.reason, 120),
        currentCommitment: sanitizeStr(casework?.commitmentSummary, 400),
        suitFiled: Boolean(casework?.suitFile?.suitFiled),
        cgtmseCovered: Boolean(casework?.cgtmse?.isCovered),
        seizureStatus: sanitizeStr(casework?.seizureTracking?.seizureStatus, 60),
      };

      const prompt = `Analyze this Indian public-sector bank ${portfolioType} credit account and provide an actionable recovery & legal recommendation.
Consider RBI/Indian banking recovery frameworks:
- Civil Court Suit (general money recovery below commercial/DRT thresholds or non-commercial)
- Commercial Court (commercial/MSME disputes >= Rs 3,00,000)
- DRT (Debt Recovery Tribunal for dues >= Rs 20,00,000)
- Permanent Lok Adalat (amicable pre-litigation / up to Rs 20,00,000 or public utility/agri/small loans)
- Revenue Recovery (State agricultural/government-sponsored scheme dues like KCC/PMMY/Kissan/Farm Machinery)
- SARFAESI Act Sec 13(2) / 13(4) & Hypothecation Seizure (secured loans > Rs 1,00,000 non-agri or commercial/housing/vehicle security, or asset seizure by empanelled agent)
- Sale to ARC (deeply aged D3/Loss assets with high unrecovered contractual dues)
- Preventive Restructuring / OTS / CA-SB Set-Off (especially for SMA0/SMA1/SMA2 or accounts with CA/SB balance or strong commitment)

Account JSON:
${JSON.stringify(contextPayload, null, 2)}

Return concise, practical branch-officer guidance plus tailored communication drafts (SMS max 160 chars, WhatsApp, IVR voice script, and Email).`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are an expert Senior Credit Recovery & Banking Legal Strategist for Indian Public Sector Banks. Be accurate about Indian INR amounts (Lakhs/Crores), legal forum thresholds, CGTMSE claim timelines, and polite yet firm borrower outreach.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recommendedAction: { type: Type.STRING },
              legalForum: { type: Type.STRING },
              priorityTier: { type: Type.STRING },
              priorityScore: { type: Type.INTEGER },
              rationale: { type: Type.STRING },
              actionSteps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              draftSms: { type: Type.STRING },
              draftWhatsapp: { type: Type.STRING },
              draftIvrScript: { type: Type.STRING },
              draftEmailSubject: { type: Type.STRING },
              draftEmailBody: { type: Type.STRING },
            },
            required: [
              'recommendedAction',
              'legalForum',
              'priorityTier',
              'priorityScore',
              'rationale',
              'actionSteps',
              'draftSms',
              'draftWhatsapp',
              'draftIvrScript',
              'draftEmailSubject',
              'draftEmailBody',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      return res.json(parsed);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to generate AI recovery strategy.';
      console.error('AI recommend-action error:', msg);
      return res.status(500).json({ error: msg });
    }
  });

  // AI Route 2: Formal Notice Drafting (Legal, Seizure, SARFAESI 13(2)/13(4), Lok Adalat, Revenue Recovery, Recall)
  app.post('/api/ai/draft-notice', async (req: Request, res: Response) => {
    try {
      const { portfolioType, account, noticeType, assignedAgentName, filingCourt, customInstructions, dataAsOnDate } = req.body ?? {};
      if (!account || typeof account !== 'object' || typeof noticeType !== 'string') {
        return res.status(400).json({ error: 'Missing account or noticeType.' });
      }

      const ai = getAiClient();
      const claimBasisLabel = portfolioType === 'NPA' ? 'Total Contractual Liability (Notice Demand Basis)' : 'Overdue Amount (With Total Liability)';
      const claimAmount = portfolioType === 'NPA' ? sanitizeNum(account.contractualLiability) : sanitizeNum(account.overdueAmount);
      const bookLiab = sanitizeNum(account.bookLiability || account.liability);
      const prompt = `Draft a formal, ready-to-print Indian Bank Recovery Notice for Saundatti Branch [00691] (Regional Office Belagavi, Circle Office Hubballi).
Notice must explicitly start its subject/reference block as "w.r.t. Loan Account No. ${sanitizeStr(account.accountNo, 40)} (${sanitizeStr(portfolioType, 10)}) in the name of ${sanitizeStr(account.borrowerName, 160)}".
Notice Type: ${sanitizeStr(noticeType, 60)}
Portfolio: ${sanitizeStr(portfolioType, 10)}
Portfolio Data As-On Date: ${sanitizeStr(dataAsOnDate, 32) || 'Latest Branch Record'}
Account Number: ${sanitizeStr(account.accountNo, 40)}
Customer ID: ${sanitizeStr(account.customerId, 40)}
Borrower Name: ${sanitizeStr(account.borrowerName, 160)}
Address: ${sanitizeStr(account.address, 300)}
Product / Scheme: ${sanitizeStr(account.product, 120)}
Sanction Date: ${sanitizeStr(account.sanctionDate, 32)}
NPA / Overdue Date: ${sanitizeStr(account.npaDate || account.existingOverdueDate, 32)}
Sanctioned Limit: INR ${sanitizeNum(account.sanctionAmount || account.limit).toLocaleString('en-IN')}
Book Liability (Balance Outstanding): INR ${bookLiab.toLocaleString('en-IN')}
${claimBasisLabel}: INR ${claimAmount.toLocaleString('en-IN')}
CRITICAL RULE: For NPA notices, base the statutory demand/claim amount strictly on Contractual Liability (INR ${claimAmount.toLocaleString('en-IN')}) along with future contractual interest and costs, while referencing Book Liability (INR ${bookLiab.toLocaleString('en-IN')}) in the w.r.t. account particulars.
Assigned Advocate / Seizure Agent: ${sanitizeStr(assignedAgentName, 140) || 'Branch Recovery & Legal Desk'}
Court / Forum / Jurisdiction: ${sanitizeStr(filingCourt, 120) || 'Competent Civil / DRT / Revenue Jurisdiction, Saundatti & Belagavi'}
Officer Instructions: ${sanitizeStr(customInstructions, 400) || 'Standard statutory demand with 15-day cure / seizure compliance window.'}

If Notice Type is Seizure_Notice_13_4, explicitly reference hypothecated/charged asset inspection & peaceful possession/seizure authorization assigned to the empanelled Seizure/Recovery Agent named above, inventory panchnama requirement, and redemption right prior to auction.
Return JSON with subject (include "w.r.t. A/c ${sanitizeStr(account.accountNo, 40)}"), referenceNo, and full formal notice body text (plain structured text with clear paragraphs and signature blocks).`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Senior Banking Legal Counsel in India. Draft legally accurate, formal, plain-text bank notices suitable for printing on official branch letterhead.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subject: { type: Type.STRING },
              referenceNo: { type: Type.STRING },
              body: { type: Type.STRING },
            },
            required: ['subject', 'referenceNo', 'body'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      return res.json(parsed);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to draft notice.';
      console.error('AI draft-notice error:', msg);
      return res.status(500).json({ error: msg });
    }
  });

  // AI Route 3: Executive Portfolio Curtailment & Recovery Brief
  app.post('/api/ai/portfolio-brief', async (req: Request, res: Response) => {
    try {
      const { summaryStats } = req.body ?? {};
      if (!summaryStats || typeof summaryStats !== 'object') {
        return res.status(400).json({ error: 'Missing summaryStats.' });
      }

      const ai = getAiClient();
      const prompt = `Review these Saundatti Branch [00691] SMA and NPA summary statistics and provide an executive branch recovery strategy brief focused on curtailing SMA slippage and accelerating NPA resolution across amount buckets:
${JSON.stringify(summaryStats).slice(0, 4000)}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Regional Credit Recovery Head advising a Branch Manager. Be concise, quantitative, and practical.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              curtailmentInsights: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              topPriorities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              recommendedCampaign: { type: Type.STRING },
            },
            required: ['headline', 'curtailmentInsights', 'topPriorities', 'recommendedCampaign'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      return res.json(parsed);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to generate portfolio brief.';
      console.error('AI portfolio-brief error:', msg);
      return res.status(500).json({ error: msg });
    }
  });

  // Mount Vite middleware in development or serve built assets in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aegis Credit Recovery server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup error:', err);
  process.exit(1);
});
