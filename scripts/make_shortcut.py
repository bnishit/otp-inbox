"""Create a private import file. The ingest key never enters console output."""
from pathlib import Path
import os
import json
import argparse
import plistlib
import re
import uuid
from setup import DEFAULT, bridge_headers, validate_url

def uid():
    return str(uuid.uuid4()).upper()

def text(value, attachment=None):
    data = {'string': value}
    if attachment:
        data['attachmentsByRange'] = {'{0, 1}': attachment}
    return {'Value': data, 'WFSerializationType': 'WFTextTokenString'}

def output(identifier, name):
    return {'Type': 'ActionOutput', 'OutputUUID': identifier, 'OutputName': name}

def dictionary(items):
    return {'Value': {'WFDictionaryFieldValueItems': [
        {'WFItemType': 0, 'WFKey': text(k), 'WFValue': v} for k, v in items.items()]},
        'WFSerializationType': 'WFDictionaryFieldValue'}

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--settings',type=Path,default=DEFAULT)
parser.add_argument('--spending',metavar='URL',help='Make the Spending Inbox shortcut for this spending service instead')
args=parser.parse_args()
label = re.search(r'const LABEL = /(.*)/ig;', (Path(__file__).resolve().parents[1]/'bridge.ts').read_text()).group(1)
phone_pattern = r'(?is)^(?:(?=.*(?:' + label + r')).+|\s*(?=[A-Z\d-]*\d)[A-Z\d-]{4,12}\s*)$'
if args.spending:
    name = 'Spending Inbox'
    env = dict(line.split('=', 1) for line in (args.settings.parent/'spending.env').read_text().splitlines() if '=' in line)
    url, headers = validate_url(args.spending)+'/v1/message', {'Authorization': 'Bearer '+env['SPENDING_INGEST_TOKEN']}
    # An amount and a payment word. The service makes the real decision and refuses login codes.
    phone_pattern = (r'(?is)^(?=.*(?:\b(?:rs|inr|usd|eur|gbp|aed)\.?\s*\d|₹\s*\d|\b(?:debited|credited) by \d))'
        r'(?=.*\b(?:debited|credited|spent|withdrawn|wdl|sent|paid|payment|charged|purchase|refund(?:ed)?|revers(?:ed|al)|txn|transaction|money transfer)\b).+$')
else:
    name, config = 'OTP Inbox', json.loads(args.settings.read_text())
    url, headers = config['url']+'/v1/sms', bridge_headers(config, config['ingest_token'])
date_id, match_id = uid(), uid()
actions = [
    {'WFWorkflowActionIdentifier': 'is.workflow.actions.format.date', 'WFWorkflowActionParameters': {
        'UUID': date_id, 'WFDate': text('\ufffc', {'Type': 'CurrentDate'}),
        'WFDateFormatStyle': 'Custom', 'WFDateFormat': "yyyy-MM-dd'T'HH:mm:ss.SSSXXXXX"}},
    {'WFWorkflowActionIdentifier': 'is.workflow.actions.text.match', 'WFWorkflowActionParameters': {
        'UUID': match_id, 'WFMatchTextPattern': phone_pattern,
        'text': text('\ufffc', {'Type': 'ExtensionInput'})}},
    {'WFWorkflowActionIdentifier': 'is.workflow.actions.downloadurl', 'WFWorkflowActionParameters': {
        'UUID': uid(), 'WFURL': url, 'WFHTTPMethod': 'POST',
        'ShowHeaders': True, 'WFHTTPHeaders': dictionary({k: text(v) for k, v in headers.items()}),
        'WFHTTPBodyType': 'JSON', 'WFJSONValues': dictionary({
            'message': text('\ufffc', output(match_id, 'Matches')),
            'received_at': text('\ufffc', output(date_id, 'Formatted Date'))})}},
]
workflow = {'WFWorkflowName': name, 'WFWorkflowClientVersion': '2302.0.4',
    'WFWorkflowMinimumClientVersion': 900, 'WFWorkflowMinimumClientVersionString': '900',
    'WFWorkflowIcon': {'WFWorkflowIconStartColor': 4282601983, 'WFWorkflowIconGlyphNumber': 59511},
    'WFWorkflowTypes': [], 'WFWorkflowInputContentItemClasses': ['WFStringContentItem'],
    'WFWorkflowHasShortcutInputVariables': True, 'WFWorkflowActions': actions,
    'WFWorkflowImportQuestions': [], 'WFWorkflowOutputContentItemClasses': []}
path = args.settings.parent / (name+'.unsigned.shortcut')
with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'wb') as handle:
    plistlib.dump(workflow, handle, fmt=plistlib.FMT_BINARY)
print('Private shortcut file created (key hidden).')
