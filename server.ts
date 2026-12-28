import { traceBridge } from './tracing';
import {createAuditStore} from './audit';
import {createSmsShadow} from './sms-shadow';
import {createOtpResolver,createExampleLoader} from './otp-ai';
import {createMcp} from './mcp';
import {createGmailPush} from './email/gmail-push';
import {validateLinkRules} from './login';
import {createBridge,reply} from './bridge';
import {createRelay,relayPayments} from './payments';

if (import.meta.main) {
  const ingestKey = Bun.env.OTP_INGEST_TOKEN || '';
  const clients = JSON.parse(Bun.env.OTP_CLIENT_TOKENS || '{}');
  if (ingestKey.length < 32 || !Object.keys(clients).length || Object.values(clients).some(key => typeof key !== 'string' || key.length < 32)) throw new Error('OTP credentials are missing');
  const emailSources = JSON.parse(Bun.env.OTP_EMAIL_SOURCES || '{}');
  const aiKeys={key:Bun.env.OTP_AI_OPENAI_KEY||'',openrouterKey:Bun.env.OTP_AI_OPENROUTER_KEY||''};
  const resolver=Bun.env.OTP_AI_MODE==='resolve'?createOtpResolver({...aiKeys,loadExamples:Bun.env.OTP_POLICY_URL?createExampleLoader(Bun.env.OTP_POLICY_URL):undefined}):undefined;
  const shadow=resolver?undefined:createSmsShadow({enabled:Bun.env.OTP_AI_SHADOW==='true',...aiKeys});
  const audit = Bun.env.OTP_AUDIT_DATABASE_URL ? await createAuditStore(Bun.env.OTP_AUDIT_DATABASE_URL) : undefined;
  const inbox = traceBridge(createBridge(ingestKey, clients, Date.now, emailSources, validateLinkRules(JSON.parse(Bun.env.OTP_LOGIN_LINK_RULES || '[]')),shadow,resolver,Bun.env.OTP_DIAGNOSTICS_TOKEN||'',audit));
  const relay = Bun.env.SPENDING_URL && Bun.env.SPENDING_KEY ? createRelay(Bun.env.SPENDING_URL,Bun.env.SPENDING_KEY) : undefined;
  const bridge = relay ? relayPayments(inbox,ingestKey,relay) : inbox;
  const mcp = createMcp(bridge, clients);
  const push = Bun.env.GMAIL_PUSH_CONFIG ? createGmailPush(JSON.parse(Bun.env.GMAIL_PUSH_CONFIG),emailSources,bridge,fetch,Date.now,relay,JSON.parse(Bun.env.SPENDING_MAIL||'{}')) : null;
  if (push) await push.start();
  Bun.serve({ port: Number(Bun.env.PORT || 8787), maxRequestBodySize: 16384, idleTimeout: 35,
    fetch: async req => {
      const rpc = await mcp(req);
      if (rpc) return rpc;
      const pushed = await push?.handle(req);
      if (pushed) return pushed;
      const response = await bridge(req);
      if (push && response.ok && new URL(req.url).pathname === '/v1/source-heartbeat') await push.renewDue();
      return response;
    }, error: () => reply({ error: 'internal_error' }, 500) });
}
