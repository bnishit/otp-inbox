import importlib.util,json,os,tempfile,unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('setup',Path(__file__).with_name('setup.py'));setup=importlib.util.module_from_spec(spec);spec.loader.exec_module(setup)

class SetupTest(unittest.TestCase):
    def test_account_binding_and_private_files(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'settings.json';c=setup.create('https://inbox.example.test',['personal=owner@example.test'],['codex','claude']);setup.render(c,path)
            self.assertNotEqual(c['clients']['codex'],c['clients']['claude'])
            for p in Path(d).rglob('*'):
                if p.is_file():self.assertEqual(p.stat().st_mode&0o777,0o600)
            self.assertIn('owner@example.test',(Path(d)/'email/personal/Code.gs').read_text())
            self.assertNotIn(c['clients']['claude'],(Path(d)/'agents/codex.env').read_text())
            env={line.partition('=')[0]:line.partition('=')[2] for line in (Path(d)/'server.env').read_text().splitlines()}
            self.assertEqual(json.loads(env['OTP_EMAIL_SOURCES'])['personal']['token'],c['mailboxes']['personal']['token'])
    def test_alias_and_link_config_preserve_credentials_and_emit_rules(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'settings.json';c=setup.create('https://inbox.example.test',['personal=owner@example.test'],['browser','codex'])
            before=json.dumps(c['clients'],sort_keys=True);source_key=c['mailboxes']['personal']['token']
            c['mailboxes']['personal']['aliases']=['alias@example.test']
            c['login_link_rules']=[{'service':'Afterspan','sender':'signin@example.test','origin':'https://afterspan.example.test','pathname':'/app','parameter':'sign-in','location':'fragment','max_age_seconds':600}]
            setup.render(c,path)
            env={line.partition('=')[0]:line.partition('=')[2] for line in (Path(d)/'server.env').read_text().splitlines()}
            self.assertEqual(json.loads(env['OTP_LOGIN_LINK_RULES']),c['login_link_rules'])
            self.assertEqual(json.dumps(c['clients'],sort_keys=True),before)
            self.assertEqual(json.loads(env['OTP_EMAIL_SOURCES'])['personal']['token'],source_key)
            self.assertEqual(json.loads(env['OTP_EMAIL_SOURCES'])['personal']['aliases'],['alias@example.test'])
            scopes=json.loads((Path(d)/'email/personal/appsscript.json').read_text())['oauthScopes']
            self.assertIn('https://www.googleapis.com/auth/gmail.readonly',scopes)
            self.assertNotIn('https://mail.google.com/',scopes)
    def test_rejects_unsafe_urls_and_duplicate_accounts(self):
        for u in ['http://public.example.test','https://user:password@example.test','https://example.test/path','https://example.test/?key=x']:
            with self.assertRaises(ValueError):setup.validate_url(u)
        with self.assertRaises(ValueError):setup.create('https://example.test',['a=x@example.test','b=x@example.test'],['codex'])
    def test_site_key_reaches_every_client_and_is_dropped_when_the_host_changes(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'settings.json';c=setup.create('https://site.example.test',['personal=owner@example.test'],['codex'])
            setup.move(c,'https://site.example.test','s'*40);setup.render(c,path);storage=c['storage_key']
            files=[Path(d)/'agents/codex.env',Path(d)/'email/personal/Code.gs']
            for f in files:self.assertIn('s'*40,f.read_text())
            self.assertNotIn('s'*40,(Path(d)/'server.env').read_text())
            setup.move(c,'https://site.example.test/');self.assertIn('site_token',c)
            setup.move(c,'https://other.example.test');setup.render(c,path)
            for f in files:self.assertNotIn('s'*40,f.read_text())
            self.assertEqual(c['storage_key'],storage)
            with self.assertRaises(ValueError):setup.move(c,'https://site.example.test','two words here!!')

    def test_payments_shortcut_keeps_login_codes_and_adds_every_example_payment(self):
        import plistlib,re,subprocess,sys
        def make(d,*extra):
            subprocess.run([sys.executable,str(Path(__file__).with_name('make_shortcut.py')),'--settings',str(Path(d)/'settings.json'),*extra],check=True,capture_output=True)
            workflow=plistlib.loads((Path(d)/'OTP Inbox.unsigned.shortcut').read_bytes())
            return [a['WFWorkflowActionParameters'] for a in workflow['WFWorkflowActions']]
        with tempfile.TemporaryDirectory() as d:
            setup.render(setup.create('https://inbox.example.test',[],['codex']),Path(d)/'settings.json')
            before,after=make(d),make(d,'--payments')
            self.assertEqual(before[2]['WFURL'],after[2]['WFURL'])
            codes,both=(re.compile(x[1]['WFMatchTextPattern']) for x in (before,after))
            for t in ['123456 is your Amazon OTP.','849203','Your login code is 7351']:self.assertTrue(codes.search(t) and both.search(t))
            for e in json.loads((Path(__file__).parents[1]/'spending/receipt-examples.json').read_text()):
                if 'kind' in e:self.assertEqual(both.search(e['text']).group(0),e['text'])
            for t in ['See you at 8, bring the documents','Lunch was Rs 300']:self.assertFalse(both.search(t))

if __name__=='__main__':unittest.main()
