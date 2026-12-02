# F154 Join an Enterprise — Test Guide

Needs a Fabric server with migration `0099_employee_join_code` and at least one listed model. Set `KODAX_SPACE_ENTERPRISE_URL` to test against a server other than production; it must serve the web pages as well as `/api` (locally, the web dev server). Starting the Fabric console migrates its database: use a throwaway one.

1. In Fabric, sign in as an employee and open 工作台 > 个人中心. It shows their details, then the enterprise and its invitation code: 16 capital letters and digits, the same on every visit. Another employee's code differs. Someone with no enterprise has none. 员工管理 shows no codes, and the super admin's menu has no 个人中心.
2. In Space, open Settings > 加入企业. A wrong code shows the server's error. The right one, also pasted in lower case or with spaces, joins at once.
3. The entry becomes the enterprise's name and shows the sign-in page. Its methods match the server's own sign-in page.
4. Sign in with a colleague's account: refused, and still joined.
5. Sign in as the code's owner with each method. For DingTalk scan, finish in the browser; also cancel once, and once close and reopen Settings while waiting.
6. The page shows only the workbench an employee sees in the browser, already signed in, with no menu or header; a page opened from it (查看全部, 接入配置) has 返回工作台; the Settings header shows the name, department and sign-out. Signed in as an administrator, it still shows the employee workbench. Models & providers shows one provider named "企业-<name>". Pick one of its models and send a message. An existing default provider has not changed; with none, the enterprise's is the default.
7. In Fabric, list another model and reopen Settings: the model appears.
8. In Models & providers, "企业-<name>" has its own section, uses the OpenAI protocol, and has only Test and Set default: no edit, key or delete buttons. A custom provider cannot use `KODAX_SPACE_ENTERPRISE_API_KEY`.
9. Restart Space. The enterprise, the sign-in and the provider are still there.
10. Disconnect the network. Signing out reports the error and changes nothing. Reconnect and sign out: the provider is gone and the device's API Key is gone in Fabric.
11. Replace the code on 个人中心. Signing in with the old one returns to the code form. A device that is already signed in keeps working.
12. Leave the enterprise. The entry reads 加入企业 again.

Automated: `electron/enterprise/*.test.ts` and `tests/e2e/enterprise-join.spec.ts` (with a stand-in server).
