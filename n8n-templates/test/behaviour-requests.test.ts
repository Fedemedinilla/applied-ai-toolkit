// Every request a template builds leaves with that body and with your credential, appends never
// overwrite a sheet, and reads, appends and alerts to you keep three tries (README, Design rules).
// The tests in test/ render the expressions of a node; n8n ignores them when the switches checked
// here are off.

import { describe, expect, it } from 'vitest';
import { type WorkflowNode, loadTemplates, mainTargets, nodeNamed, workingNodes } from '../harness/workflow.ts';

const templates = loadTemplates();
const all = templates.flatMap(({ base, workflow }) => workingNodes(workflow).map((node) => ({ base, node })));
const ofType = (type: string) => all.filter(({ node }) => node.type === type);
const named = (nodes: { base: string; node: WorkflowNode }[]) => nodes.map(({ base, node }) => `${base}: ${node.name}`).sort();

const http = ofType('n8n-nodes-base.httpRequest');
const sheets = ofType('n8n-nodes-base.googleSheets');

describe('HTTP requests', () => {
  const withBody = http.filter(({ node }) => node.parameters.jsonBody !== undefined);

  it('POSTs the JSON body it builds, on every node that has one', () => {
    expect(named(withBody)).toEqual([
      'calendly-booking-to-sheets-and-whatsapp: Confirm on WhatsApp',
      'form-to-claude-summary-to-slack: Post to Slack',
      'mercadopago-payment-to-afip-invoice: Issue invoice (AFIP)',
      'tiendanube-order-to-sheets-and-whatsapp: WhatsApp to customer',
      'whatsapp-to-claude-lead-rating-to-hubspot: Create contact in HubSpot',
    ]);
    for (const { node } of withBody) {
      expect(node.parameters, node.name).toMatchObject({ method: 'POST', sendBody: true, specifyBody: 'json' });
    }
  });

  it('sends a header credential on every call to a provider API', () => {
    // Slack's secret is the webhook URL, and the report source is the reader's own URL.
    const authenticated = http.filter(({ node }) => !['Post to Slack', 'Fetch data (HTTP)'].includes(node.name));
    expect(authenticated).toHaveLength(7);
    for (const { node } of authenticated) {
      expect(node.parameters, node.name).toMatchObject({ authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth' });
    }
  });
});

describe('Google Sheets', () => {
  it('only appends rows, so no run overwrites or clears what is there', () => {
    expect(sheets).toHaveLength(8);
    for (const { base, node } of sheets) expect(node.parameters.operation, base).toBe('append');
  });
});

describe('retries', () => {
  it('gives three tries to every Sheets append, read and alert to the owner', () => {
    const owner = ['Alert on Telegram', 'Post to Slack', 'Create draft reply', 'Send report'];
    const must = all.filter(
      ({ node }) => node.type === 'n8n-nodes-base.googleSheets' || node.name.startsWith('Fetch ') || owner.includes(node.name),
    );
    expect(must).toHaveLength(8 + 4 + owner.length);
    for (const { base, node } of must) expect(node, `${base}: ${node.name}`).toMatchObject({ retryOnFail: true, maxTries: 3 });
  });
});

describe('the Meta verification request', () => {
  const { workflow } = templates.find(({ base }) => base.startsWith('whatsapp-'))!;

  it('is answered by the respond node, with the challenge as plain text', () => {
    expect(nodeNamed(workflow, 'Verify webhook (GET)').parameters).toMatchObject({ httpMethod: 'GET', responseMode: 'responseNode' });
    expect(mainTargets(workflow, 'Verify webhook (GET)')).toEqual(['Verify token matches?']);
    expect(nodeNamed(workflow, 'Return challenge')).toMatchObject({
      type: 'n8n-nodes-base.respondToWebhook',
      parameters: { respondWith: 'text' },
    });
    expect(nodeNamed(workflow, 'Reject (403)').type).toBe('n8n-nodes-base.respondToWebhook');
  });
});
