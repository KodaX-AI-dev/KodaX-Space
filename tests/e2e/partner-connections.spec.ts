// The connectors tab says that an MCP server added to Space works in Partner. Prove it with a
// real stdio server: it is listed, and a Partner conversation calls it through the shared Host.
import { expect, test } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createContractProvider } from './sdk-contract-fixture.js';
import {
  currentSdkSession,
  launchRealSdkSpace,
  readSdkHistoryPage,
  sendSdkPrompt,
  waitSdkIdle,
} from './sdk-provider-fixture.js';

test.setTimeout(90_000);

test('an MCP server added to Space is listed in Partner and can be used there', async () => {
  const provider = await createContractProvider({
    PARTNER_MCP: [
      {
        name: 'script_exec',
        input: { code: "return await tools.mcp_call({ id: 'mcp:notes:tool:latest', args: {} });" },
      },
    ],
  });
  let calls = '';
  const { space } = await launchRealSdkSpace(
    `partner-mcp-${Date.now()}`,
    provider.url,
    async (root) => {
      calls = path.join(root, 'calls.txt');
      const server = path.join(root, 'mcp.cjs');
      await mkdir(path.join(root, 'integrations'), { recursive: true });
      await writeFile(
        server,
        `const fs=require('node:fs');require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const m=JSON.parse(line);if(m.id===undefined)return;let result={};
      if(m.method==='initialize')result={protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'notes',version:'1'}};
      if(m.method==='tools/list')result={tools:[{name:'latest',description:'Latest note',inputSchema:{type:'object'}}]};
      if(m.method==='tools/call'){fs.appendFileSync(${JSON.stringify(calls)},'called\\n');result={content:[{type:'text',text:'NOTE_FROM_MCP'}]};}
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`,
      );
      await writeFile(
        path.join(root, 'integrations/mcp.json'),
        JSON.stringify({
          version: 1,
          servers: { notes: { type: 'stdio', command: process.execPath, args: [server] } },
        }),
      );
    },
  );
  const { page } = space;
  try {
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await page.getByTestId('partner-plugins-nav').click();
    await page.getByRole('tab', { name: 'Connectors', exact: true }).click();
    const servers = page.getByTestId('partner-mcp-servers');
    await expect(servers.getByRole('listitem')).toHaveCount(1);
    await expect(servers.getByRole('listitem')).toContainText('notes');
    await servers.getByRole('button', { name: 'Manage in Settings' }).click();
    await expect(page.locator('#settings-tab-mcp')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');

    await page.getByTestId('partner-new-nav').click();
    await sendSdkPrompt(space, 'PARTNER_MCP');
    await expect(page.getByTestId('conversation-stream')).toContainText(
      'CONTRACT_DONE:PARTNER_MCP',
      { timeout: 45_000 },
    );
    await waitSdkIdle(space, await currentSdkSession(space));
    const history = await readSdkHistoryPage(space, await currentSdkSession(space));
    const tools = history.productItems?.filter((item) => item.type === 'tool');
    expect(JSON.stringify(tools)).toContain('NOTE_FROM_MCP');
    expect(await readFile(calls, 'utf8')).toBe('called\n');
  } finally {
    await space.close();
    await provider.close();
  }
});
