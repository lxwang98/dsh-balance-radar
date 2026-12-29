/**
 * Balance Radar — browser half.
 *
 * This file is loaded by the DeepSeek Harness client module loader: it is
 * plain ESM-free JavaScript, requires React from the page's module table and
 * returns a regular module exports object. It keeps only display state. Credentials
 * stay on the host; the browser receives a sanitised snapshot from the local
 * authenticated route.
 */

window.__ModuleLoader__.load({
  id: 'dsh-balance-radar',
  factory: function (require) {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const { useState, useEffect, useLayoutEffect, useRef, useCallback } = React

    const NS = 'balanceRadar'
    const API_PATH = '/_dsh/balance-radar/api/snapshot'
    const ALERTS_API_PATH = '/_dsh/balance-radar/api/alerts'
    const POLL_MS = 10_000
    const RETRY_MS = 3_000
    const REQUEST_TIMEOUT_MS = 20_000
    const SMS_REQUEST_TIMEOUT_MS = 15_000

    const ZH = {
      title: '余额雷达',
      live: '实时',
      loading: '正在读取余额…',
      firstLoadHint: '正在向当前模型的供应商查询，通常几秒内完成。',
      refresh: '刷新',
      refreshing: '刷新中…',
      updatedAt: '更新于 {time}',
      close: '关闭',
      model: '当前模型',
      balance: '余额',
      todaySpend: '今日已用',
      todayUsageNote: '按本地时间的今日 00:00 起统计',
      todayUsageNeedsLogin: '登录 DeepSeek 官方账号后可查看今日用量。',
      todayUsageUnavailable: '今日用量暂时无法获取，不影响余额显示。',
      todayUsageMeta: '{tokens} tokens · {requests} 次请求',
      smsTitle: '低余额提醒',
      smsManage: '设置',
      smsNotLoaded: '提醒设置状态暂未读取',
      smsNotSet: '未设置通知方式，点击设置',
      smsNotSetShort: '尚未设置通知方式',
      smsOff: '提醒已关闭',
      smsReady: '已开启 · 低于 {threshold} 发短信至 {phone}',
      alertsReady: '已开启 · 低于 {threshold} 时通知：{channels}',
      smsChannelSummary: '短信至 {phone}',
      pushWechatSummary: '微信推送',
      pushQqSummary: 'QQ 推送',
      smsIncomplete: '待完成配置 · 还缺 {fields}',
      smsNoChannels: '提醒总开关已开启，但尚未启用任何通知方式',
      smsPromptTitle: '设置低余额提醒',
      smsPromptIntro: '推荐用邮箱免费直发：QQ 邮箱或高校邮箱都可以，填写 SMTP 授权码即可。也可选择 PushPlus 微信 / QQ 推送、阿里云短信（可能需要另行付费）。各方式相互独立，可任选其一或同时开启。',
      smsEditIntro: '修改接收提醒的方式或阈值。凭据只保存在本机 DSH 凭据库中，不会回显到页面。',
      smsPhone: '手机号',
      smsPhonePlaceholder: '11 位中国大陆手机号',
      smsPhoneSaved: '已保存：{phone}（留空保持不变）',
      smsThreshold: '提醒阈值（余额显示币种）',
      smsThresholdHint: '余额严格低于此数值时提醒，默认 5.00（不换算汇率）。',
      smsEnabled: '启用低余额提醒（总开关）',
      smsEmailTitle: '推荐免费方式：邮箱直发（QQ 邮箱 / 高校邮箱）',
      smsEmailEnabled: '启用邮箱提醒',
      smsEmailNote: '由你的发件邮箱通过 SMTP 直接发给收件邮箱，不经过付费推送平台。QQ 邮箱需开启 SMTP 服务并使用授权码（不是 QQ 登录密码）；高校邮箱同样使用学校邮箱的 SMTP 服务器和授权码。',
      smsEmailTo: '收件邮箱',
      smsEmailToPlaceholder: '接收提醒的邮箱地址',
      smsEmailSaved: '已保存：{address}',
      smtpHost: 'SMTP 服务器',
      smtpHostPlaceholder: '例如 smtp.qq.com（高校请填写学校 SMTP 主机）',
      smtpPort: 'SMTP 端口',
      smtpEncryption: '加密方式',
      smtpEncryptionSsl: 'SSL/TLS（常用 465）',
      smtpEncryptionStarttls: 'STARTTLS（常用 587）',
      smtpUser: '发件邮箱（SMTP 用户名）',
      smtpUserPlaceholder: '完整的发件邮箱地址',
      smtpPassword: 'SMTP 授权码 / 密码',
      smtpPasswordPlaceholder: 'QQ 邮箱填授权码；高校邮箱填 SMTP 密码或授权码',
      smsEmailTest: '发送测试邮件',
      smsEmailTesting: '发送中…',
      smsEmailTestSent: '邮箱服务器已接受测试邮件；只有实际收到邮件才算送达。',
      emailSummary: '邮箱 {address}',
      emailLastOk: '最近通过邮箱发送 {time} 已提交（是否收到以邮箱为准）',
      emailLastFailed: '最近通过邮箱发送 {time} 失败（{code}）',
      emailAuthFailed: '邮箱 SMTP 登录失败，请检查发件邮箱、授权码和 SMTP 服务是否已开启。',
      emailRecipientRejected: '邮箱服务器拒绝了收件地址，请检查收件邮箱。',
      emailSenderRejected: '邮箱服务器拒绝了发件地址，请检查 SMTP 用户名。',
      emailTlsFailed: '无法与邮箱服务器建立加密连接，请检查 SMTP 主机、端口和加密方式。',
      emailNetworkError: '无法连接邮箱服务器，请检查 SMTP 主机、端口和网络。',
      emailTimeout: '邮箱服务器响应超时，请检查网络与 SMTP 设置。',
      emailInvalid: '邮箱或 SMTP 配置格式不正确，请检查邮箱地址、服务器、端口和授权码。',
      emailProtocolError: '邮箱服务器返回了无法识别的响应，请检查 SMTP 主机、端口和加密方式。',
      emailMessageRejected: '邮箱服务器拒绝了邮件内容，请稍后重试或检查邮箱服务设置。',
      emailProviderRejected: '邮箱服务器拒绝了邮件：{code}',
      smsAliyunTitle: '可选：阿里云短信（可能需要充值）',
      smsAliyunEnabled: '启用阿里云短信',
      smsAliyunNote: '需要先在阿里云开通短信服务，并审核通过短信签名与模板。模板变量：${provider}、${balance}、${currency}、${threshold}。',
      smsAccessKeyId: 'AccessKey ID',
      smsAccessKeySecret: 'AccessKey Secret',
      smsSignName: '短信签名',
      smsTemplateCode: '模板代码',
      smsFieldSaved: '已保存（留空保持不变）',
      smsTest: '发送测试短信',
      smsTesting: '发送中…',
      smsSaving: '保存中…',
      smsSave: '保存设置',
      smsDone: '完成',
      smsCancel: '取消',
      smsSaved: '设置已保存。',
      smsTestSent: '测试短信已提交，请查看手机。',
      smsNeverDelivered: '尚未发送通知',
      smsLastOk: '最近通知 {time} 已提交',
      smsLastFailed: '最近通知 {time} 失败（{code}）',
      pushLastOk: '最近通过{channel}通知 {time} 已提交',
      pushLastFailed: '最近通过{channel}通知 {time} 失败（{code}）',
      smsOneTimeNote: '同一余额低点只提醒一次；余额回升后再次跌破才会重新提醒。',
      smsMissingPhone: '手机号',
      smsMissingAccessKeyId: 'AccessKey ID',
      smsMissingAccessKeySecret: 'AccessKey Secret',
      smsMissingSignName: '短信签名',
      smsMissingTemplateCode: '模板代码',
      smsMissingEmailTo: '收件邮箱',
      smsMissingSmtpHost: 'SMTP 服务器',
      smsMissingSmtpUser: '发件邮箱',
      smsMissingSmtpPassword: 'SMTP 授权码',
      smsMissingThreshold: '阈值',
      smsMissingRecipient: '邮箱、手机号或 PushPlus Token',
      smsListSep: '、',
      smsInvalidPhone: '手机号格式不正确，请输入 11 位中国大陆手机号。',
      smsInvalidThreshold: '阈值格式不正确，请输入大于 0 且不超过 1000000 的金额（最多两位小数）。',
      smsInvalidField: '有一项配置过长或格式不正确。',
      smsSaveFailed: '保存设置失败，请稍后重试。',
      smsUnavailable: '凭据服务尚未就绪，无法保存设置。',
      smsConfigIncomplete: '请先补全所选通知方式的配置。',
      smsDisabled: '低余额提醒已关闭。',
      smsProviderRejected: '阿里云短信返回错误：{code}',
      pushProviderRejected: '推送服务返回错误：{code}',
      smsNetworkError: '网络错误，请检查网络后重试。',
      smsTimeout: '通知请求超时，请稍后重试。',
      smsRequestFailed: '通知请求失败：{code}',
      invalidRequestMissingRecipient: '请填写邮箱、手机号或 PushPlus Token（至少设置一种通知方式）。',
      smsPushTitle: '可选：微信 / QQ 推送（PushPlus）',
      smsPushNote: '在 pushplus.plus 微信扫码登录后复制 Token；关注“pushplus 推送加”公众号即可在微信接收。选择 QQ 时，请先按 PushPlus 的指引绑定 QQ 机器人。',
      smsPushEnabled: '启用微信 / QQ 推送',
      smsPushChannel: '推送渠道',
      smsPushChannelWechat: '微信（公众号）',
      smsPushChannelQq: 'QQ（机器人）',
      smsPushToken: 'PushPlus Token',
      smsPushTokenPlaceholder: '粘贴 PushPlus Token',
      smsPushTest: '发送测试推送',
      smsPushTesting: '发送中…',
      smsPushTestSent: '测试推送已提交，请查看微信或 QQ（以实际收到为准）。',
      quota: '额度',
      extraUsage: '额外用量',
      extraUsageOff: '额外用量未开启',
      extraUsageUsed: '已用 {amount}',
      extraUsagePercent: '已用 {percent}%',
      extraUsageValue: '{used} / {limit}',
      bonus: '赠送余额 {amount}',
      unlimited: '不限',
      noCredits: '无可用点数',
      notProvided: '未提供',
      balanceUnavailable: '当前接口不返回现金余额',
      noWindows: '供应商暂未返回额度窗口',
      window5h: '5 小时',
      windowWeekly: '每周',
      windowMonthly: '每月',
      windowSpend: '月度消费额度',
      windowCodeReview: '代码审查',
      windowOther: '其他额度',
      remaining: '剩余 {percent}%',
      used: '已用 {percent}%',
      resetsAt: '{time} 重置',
      resetSoon: '即将重置',
      footerNote: '数据来自当前模型的供应商，仅供参考，以官方账单为准。',
      refreshFailed: '暂时无法更新：{message}。正在自动重连，以下为上次结果。',
      stale: '正在重连',
      notConnected: '未连接',
      unsupportedShort: '无余额来源',
      temporarilyUnavailable: '暂时不可用',
      waitingModel: '等待选择模型',
      rateLimitedShort: '请求过于频繁',
      viewDetails: '点击查看详情',
      accountUnavailable: '账户当前不可用，余额仅供参考。',
      brandDeepSeek: 'DeepSeek',
      brandChatGpt: 'ChatGPT',
      brandClaude: 'Claude',
      brandOpenCode: 'OpenCode Go',
      openDetails: '查看 {name} 的余额与额度',
      errNoCredentials: '尚未找到登录授权',
      errServiceUnavailable: '余额服务尚未就绪',
      errProviderUnavailable: 'DeepSeek 余额服务暂时不可用',
      errAuthExpired: '登录授权已过期',
      errForbidden: '没有读取额度所需的权限',
      errRateLimited: '供应商请求过于频繁',
      errTimeout: '请求超时',
      errNetwork: '网络连接失败',
      errHttp: '供应商返回了错误',
      errInvalidResponse: '额度数据格式无法识别',
      errNoActiveProvider: '还没有可查询的模型',
      errUnsupportedProvider: '当前模型没有可用的余额来源',
      errInternal: '插件发生内部错误',
      errBackend: '无法连接插件的本地接口',
      errUnknown: '暂时无法获取余额',
      hintDeepSeek: '在左下角登录 DeepSeek 账号，或为当前 DSH 配置 DEEPSEEK_API_KEY 凭据。',
      hintChatGpt: '在 DSH 中登录 ChatGPT / Codex 订阅账号（openai-codex），或配置 OPENAI_CODEX_ACCESS_TOKEN。仅 API Key 无法读取 ChatGPT 订阅额度。',
      hintClaude: '在 DSH 中登录 Claude 订阅账号，或配置 Claude 订阅账号库 / ANTHROPIC_OAUTH_TOKEN。仅 Anthropic API Key 无法读取订阅额度。',
      hintOpenCode: '配置 OPENCODE_GO_API_KEY 或 OPENCODE_API_KEY 凭据。',
      hintUnsupported: '余额雷达目前支持 DeepSeek 官方账号、DeepSeek API、ChatGPT（Codex）、Claude 订阅和 OpenCode Go。',
      hintNoActive: '选择模型后，这里会自动显示对应供应商的余额或额度。',
      hintServiceUnavailable: '请确认 DSH 官方账号插件已启用，然后刷新重试。',
      hintNetwork: '请检查网络连接，稍后会自动重试。',
      hintReauth: '请在 DSH 中重新登录该模型账号，然后点击刷新。',
      hintRateLimited: '请稍等片刻再点击刷新。',
      hintInvalid: '供应商可能调整了接口，请刷新重试或查看插件详情。',
      hintInternal: '请重新加载页面；若仍出现，请查看 DSH 日志。',
      hintBackend: '请确认插件已启用，然后重新加载页面或重启 DSH。',
      hintGeneric: '可稍后刷新重试；若仍失败，请检查登录状态和网络。',
    }

    const EN = {
      title: 'Balance Radar',
      live: 'Live',
      loading: 'Reading balance…',
      firstLoadHint: 'Asking the selected model’s provider. This usually takes a moment.',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      updatedAt: 'Updated {time}',
      close: 'Close',
      model: 'Current model',
      balance: 'Balance',
      todaySpend: 'Used today',
      todayUsageNote: 'Since 00:00 today, local time',
      todayUsageNeedsLogin: 'Sign in to a DeepSeek official account to see today’s usage.',
      todayUsageUnavailable: 'Today’s usage is temporarily unavailable. Your balance is unaffected.',
      todayUsageMeta: '{tokens} tokens · {requests} requests',
      smsTitle: 'Low-balance alerts',
      smsManage: 'Set up',
      smsNotLoaded: 'Alert setup status is not available yet',
      smsNotSet: 'No alert method set — click to set up',
      smsNotSetShort: 'No alert method set yet',
      smsOff: 'Alerts are turned off',
      smsReady: 'On · text {phone} when balance is below {threshold}',
      alertsReady: 'On · below {threshold}: {channels}',
      smsChannelSummary: 'SMS to {phone}',
      pushWechatSummary: 'WeChat push',
      pushQqSummary: 'QQ push',
      smsIncomplete: 'Setup incomplete · missing {fields}',
      smsNoChannels: 'Master alert switch is on, but no notification method is enabled',
      smsPromptTitle: 'Set up low-balance alerts',
      smsPromptIntro: 'Recommended free option: direct email. QQ Mail and university SMTP mailboxes both work with an SMTP authorization code. You can also choose PushPlus for WeChat / QQ push or Aliyun SMS (which may require prepaid credit). Each method is independent: use any one, or several.',
      smsEditIntro: 'Change the alert method or threshold. Credentials stay in the local DSH credential store and are never shown again.',
      smsPhone: 'Phone number',
      smsPhonePlaceholder: '11-digit mainland China mobile number',
      smsPhoneSaved: 'Saved: {phone} (leave blank to keep)',
      smsThreshold: 'Alert threshold (balance currency)',
      smsThresholdHint: 'Alerts fire when the balance is strictly below this amount. Default: 5.00 (no FX conversion).',
      smsEnabled: 'Enable low-balance alerts (master switch)',
      smsEmailTitle: 'Recommended free option: direct email (QQ Mail / university SMTP)',
      smsEmailEnabled: 'Enable email alerts',
      smsEmailNote: 'Your sender mailbox delivers directly to the recipient inbox over SMTP, without a paid push platform. QQ Mail needs SMTP enabled and an authorization code (not your QQ login password). For university mail, use your school mailbox SMTP server and authorization code.',
      smsEmailTo: 'Recipient email',
      smsEmailToPlaceholder: 'Inbox that should receive alerts',
      smsEmailSaved: 'Saved: {address}',
      smtpHost: 'SMTP server',
      smtpHostPlaceholder: 'For example smtp.qq.com (or your university SMTP host)',
      smtpPort: 'SMTP port',
      smtpEncryption: 'Encryption',
      smtpEncryptionSsl: 'SSL/TLS (usually 465)',
      smtpEncryptionStarttls: 'STARTTLS (usually 587)',
      smtpUser: 'Sender email (SMTP username)',
      smtpUserPlaceholder: 'Full sender email address',
      smtpPassword: 'SMTP authorization code / password',
      smtpPasswordPlaceholder: 'QQ Mail: authorization code; university mail: SMTP password or code',
      smsEmailTest: 'Send test email',
      smsEmailTesting: 'Sending…',
      smsEmailTestSent: 'The mail server accepted the test email; delivery is confirmed only when you actually receive it.',
      emailSummary: 'Email {address}',
      emailLastOk: 'Last email {time}: submitted (receipt is not confirmed)',
      emailLastFailed: 'Last email {time}: failed ({code})',
      emailAuthFailed: 'SMTP sign-in failed. Check the sender email, authorization code and whether SMTP is enabled.',
      emailRecipientRejected: 'The mail server rejected the recipient address. Check the recipient email.',
      emailSenderRejected: 'The mail server rejected the sender address. Check the SMTP username.',
      emailTlsFailed: 'Could not establish an encrypted connection. Check the SMTP host, port and encryption.',
      emailNetworkError: 'Could not connect to the mail server. Check the SMTP host, port and network.',
      emailTimeout: 'The mail server timed out. Check the network and SMTP settings.',
      emailInvalid: 'The email or SMTP configuration has an invalid format. Check the addresses, server, port and authorization code.',
      emailProtocolError: 'The mail server returned an unrecognized response. Check the SMTP host, port and encryption.',
      emailMessageRejected: 'The mail server rejected the message. Try again later or check the mailbox service settings.',
      emailProviderRejected: 'The mail server rejected the message: {code}',
      smsAliyunTitle: 'Optional: Aliyun SMS (may require prepaid credit)',
      smsAliyunEnabled: 'Enable Aliyun SMS',
      smsAliyunNote: 'You need an active Aliyun SMS service and an approved sign name and template. Template variables: ${provider}, ${balance}, ${currency}, ${threshold}.',
      smsAccessKeyId: 'AccessKey ID',
      smsAccessKeySecret: 'AccessKey Secret',
      smsSignName: 'SMS sign name',
      smsTemplateCode: 'Template code',
      smsFieldSaved: 'Saved (leave blank to keep)',
      smsTest: 'Send test SMS',
      smsTesting: 'Sending…',
      smsSaving: 'Saving…',
      smsSave: 'Save settings',
      smsDone: 'Done',
      smsCancel: 'Cancel',
      smsSaved: 'Settings saved.',
      smsTestSent: 'Test SMS submitted. Check your phone.',
      smsNeverDelivered: 'No notification sent yet',
      smsLastOk: 'Last notification {time}: submitted',
      smsLastFailed: 'Last notification {time}: failed ({code})',
      pushLastOk: 'Last {channel} notification {time}: submitted',
      pushLastFailed: 'Last {channel} notification {time}: failed ({code})',
      smsOneTimeNote: 'Each low-balance episode triggers once. It re-arms only after the balance recovers above the threshold.',
      smsMissingPhone: 'phone number',
      smsMissingAccessKeyId: 'AccessKey ID',
      smsMissingAccessKeySecret: 'AccessKey Secret',
      smsMissingSignName: 'SMS sign name',
      smsMissingTemplateCode: 'template code',
      smsMissingEmailTo: 'recipient email',
      smsMissingSmtpHost: 'SMTP server',
      smsMissingSmtpUser: 'sender email',
      smsMissingSmtpPassword: 'SMTP authorization code',
      smsMissingThreshold: 'threshold',
      smsMissingRecipient: 'email, phone number or PushPlus token',
      smsListSep: ', ',
      smsInvalidPhone: 'Enter a valid 11-digit mainland China mobile number.',
      smsInvalidThreshold: 'Enter a threshold above 0 and at most 1000000, with at most two decimals.',
      smsInvalidField: 'One of the values is too long or invalid.',
      smsSaveFailed: 'Could not save settings. Please try again.',
      smsUnavailable: 'The credential service is not ready, so settings cannot be saved.',
      smsConfigIncomplete: 'Complete the settings for the selected notification method first.',
      smsDisabled: 'Low-balance alerts are turned off.',
      smsProviderRejected: 'Aliyun SMS rejected the request: {code}',
      pushProviderRejected: 'The push service returned an error: {code}',
      smsNetworkError: 'Network error. Check your connection and try again.',
      smsTimeout: 'The notification request timed out. Please try again.',
      smsRequestFailed: 'Notification request failed: {code}',
      invalidRequestMissingRecipient: 'Enter an email address, phone number or PushPlus token (at least one notification method is required).',
      smsPushTitle: 'Optional: WeChat / QQ push (PushPlus)',
      smsPushNote: 'Sign in to pushplus.plus with WeChat and copy the token. Follow the PushPlus official account to receive WeChat messages. For QQ, first bind the QQ bot as instructed by PushPlus.',
      smsPushEnabled: 'Enable WeChat / QQ push',
      smsPushChannel: 'Push channel',
      smsPushChannelWechat: 'WeChat (official account)',
      smsPushChannelQq: 'QQ (bot)',
      smsPushToken: 'PushPlus token',
      smsPushTokenPlaceholder: 'Paste your PushPlus token',
      smsPushTest: 'Send test push',
      smsPushTesting: 'Sending…',
      smsPushTestSent: 'Test push submitted. Check WeChat or QQ (actual delivery may vary).',
      quota: 'Quota',
      extraUsage: 'Extra usage',
      extraUsageOff: 'Extra usage is off',
      extraUsageUsed: '{amount} used',
      extraUsagePercent: '{percent}% used',
      extraUsageValue: '{used} / {limit}',
      bonus: 'Bonus {amount}',
      unlimited: 'Unlimited',
      noCredits: 'No credits',
      notProvided: 'Not provided',
      balanceUnavailable: 'This API does not return a cash balance',
      noWindows: 'The provider did not return quota windows',
      window5h: '5 hours',
      windowWeekly: 'Weekly',
      windowMonthly: 'Monthly',
      windowSpend: 'Monthly spend limit',
      windowCodeReview: 'Code review',
      windowOther: 'Other quota',
      remaining: '{percent}% left',
      used: '{percent}% used',
      resetsAt: 'Resets {time}',
      resetSoon: 'Resets soon',
      footerNote: 'Read from the selected model’s provider for information only. Your official bill prevails.',
      refreshFailed: 'Could not update: {message}. Reconnecting automatically; showing the last result.',
      stale: 'Reconnecting',
      notConnected: 'Not connected',
      unsupportedShort: 'No balance source',
      temporarilyUnavailable: 'Temporarily unavailable',
      waitingModel: 'Waiting for a model',
      rateLimitedShort: 'Too many requests',
      viewDetails: 'Open details',
      accountUnavailable: 'This account is currently unavailable; showing balance for reference only.',
      brandDeepSeek: 'DeepSeek',
      brandChatGpt: 'ChatGPT',
      brandClaude: 'Claude',
      brandOpenCode: 'OpenCode Go',
      openDetails: 'View {name} balance and quota',
      errNoCredentials: 'No login found',
      errServiceUnavailable: 'Balance service is not ready',
      errProviderUnavailable: 'DeepSeek balance is temporarily unavailable',
      errAuthExpired: 'Your login has expired',
      errForbidden: 'No permission to read this usage',
      errRateLimited: 'The provider is rate limiting requests',
      errTimeout: 'The request timed out',
      errNetwork: 'Network connection failed',
      errHttp: 'The provider returned an error',
      errInvalidResponse: 'The usage response could not be recognised',
      errNoActiveProvider: 'No active model to check',
      errUnsupportedProvider: 'This model has no available balance source',
      errInternal: 'The plugin hit an internal error',
      errBackend: 'Could not reach the plugin’s local endpoint',
      errUnknown: 'Could not load balance right now',
      hintDeepSeek: 'Sign in to DeepSeek at the bottom of the sidebar, or configure a DEEPSEEK_API_KEY credential for this DSH.',
      hintChatGpt: 'Sign in to a ChatGPT / Codex subscription account (openai-codex) in DSH, or configure OPENAI_CODEX_ACCESS_TOKEN. An API key alone cannot read ChatGPT subscription usage.',
      hintClaude: 'Sign in to a Claude subscription account in DSH, or configure its account vault / ANTHROPIC_OAUTH_TOKEN. An Anthropic API key alone cannot read subscription usage.',
      hintOpenCode: 'Configure an OPENCODE_GO_API_KEY or OPENCODE_API_KEY credential.',
      hintUnsupported: 'Balance Radar supports DeepSeek official accounts, DeepSeek API keys, ChatGPT (Codex), Claude subscriptions and OpenCode Go.',
      hintNoActive: 'Select a model and its provider’s balance or quota will appear here automatically.',
      hintServiceUnavailable: 'Make sure DSH’s official account plugin is enabled, then refresh.',
      hintNetwork: 'Check the network connection. It will retry automatically.',
      hintReauth: 'Sign in to that model account again in DSH, then refresh.',
      hintRateLimited: 'Wait a moment before pressing refresh again.',
      hintInvalid: 'The provider may have changed its API. Refresh, or check the plugin details.',
      hintInternal: 'Reload the page; if it keeps happening, check the DSH logs.',
      hintBackend: 'Make sure the plugin is enabled, then reload the page or restart DSH.',
      hintGeneric: 'Refresh again in a moment. If it persists, check your login and connection.',
    }

    const ERROR_KEYS = {
      no_credentials: 'errNoCredentials',
      service_unavailable: 'errServiceUnavailable',
      provider_unavailable: 'errProviderUnavailable',
      auth_expired: 'errAuthExpired',
      forbidden: 'errForbidden',
      rate_limited: 'errRateLimited',
      timeout: 'errTimeout',
      network: 'errNetwork',
      http_error: 'errHttp',
      invalid_response: 'errInvalidResponse',
      no_active_provider: 'errNoActiveProvider',
      unsupported_provider: 'errUnsupportedProvider',
      internal_error: 'errInternal',
      backend: 'errBackend',
    }

    const KIND_HINTS = {
      deepseek: 'hintDeepSeek',
      chatgpt: 'hintChatGpt',
      claude: 'hintClaude',
      'opencode-go': 'hintOpenCode',
    }

    const CODE_HINTS = {
      service_unavailable: 'hintServiceUnavailable',
      no_active_provider: 'hintNoActive',
      unsupported_provider: 'hintUnsupported',
      network: 'hintNetwork',
      timeout: 'hintNetwork',
      auth_expired: 'hintReauth',
      forbidden: 'hintReauth',
      rate_limited: 'hintRateLimited',
      invalid_response: 'hintInvalid',
      internal_error: 'hintInternal',
      backend: 'hintBackend',
    }

    const ALERT_FIELD_KEYS = {
      phone: 'smsMissingPhone',
      pushplusToken: 'smsPushToken',
      emailTo: 'smsMissingEmailTo',
      smtpHost: 'smsMissingSmtpHost',
      smtpUser: 'smsMissingSmtpUser',
      smtpPassword: 'smsMissingSmtpPassword',
      accessKeyId: 'smsMissingAccessKeyId',
      accessKeySecret: 'smsMissingAccessKeySecret',
      signName: 'smsMissingSignName',
      templateCode: 'smsMissingTemplateCode',
      threshold: 'smsMissingThreshold',
    }

    const ALERT_ERROR_KEYS = {
      invalid_phone: 'smsInvalidPhone',
      invalid_threshold: 'smsInvalidThreshold',
      invalid_field: 'smsInvalidField',
      save_failed: 'smsSaveFailed',
      unavailable: 'smsUnavailable',
      config_incomplete: 'smsConfigIncomplete',
      disabled: 'smsDisabled',
      invalid_request: 'invalidRequestMissingRecipient',
      timeout: 'smsTimeout',
      network: 'smsNetworkError',
    }

    const KIND_BRAND = {
      deepseek: 'brandDeepSeek',
      chatgpt: 'brandChatGpt',
      claude: 'brandClaude',
      'opencode-go': 'brandOpenCode',
    }

    const CATEGORY_LABELS = {
      five_hour: 'window5h',
      weekly: 'windowWeekly',
      monthly: 'windowMonthly',
      spend: 'windowSpend',
      code_review: 'windowCodeReview',
    }

    const STYLE = `
.br-root,.br-pop{--br-accent:var(--dsw-alias-brand-primary);--br-accent-soft:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);--br-hover:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent)}
.br-root{--br-sub:var(--dsw-alias-label-secondary);box-sizing:border-box;width:100%;min-width:0;font-family:inherit}
.br-dock{width:100%;min-width:0;display:flex}
.br-dock--collapsed{justify-content:center}
.br-card{appearance:none;box-sizing:border-box;width:100%;min-width:0;margin:0;border:1px solid var(--dsw-alias-border-l1);border-radius:13px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);padding:9px 11px 10px;text-align:left;font:inherit;cursor:pointer;display:flex;flex-direction:column;gap:5px;box-shadow:0 1px 2px var(--dsw-alias-border-l1);transition:border-color .16s ease,box-shadow .16s ease,background-color .16s ease}
.br-card:hover{border-color:var(--dsw-alias-border-l2);box-shadow:0 3px 12px var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.br-card:active{box-shadow:0 1px 2px var(--dsw-alias-border-l1)}
.br-card:focus-visible,.br-railBtn:focus-visible,.br-iconbtn:focus-visible,.br-refresh:focus-visible{outline:2px solid var(--br-accent);outline-offset:2px}
.br-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
.br-id{display:inline-flex;align-items:center;gap:6px;min-width:0}
.br-mark{display:inline-flex;align-items:center;justify-content:center;color:var(--br-accent);flex:none}
.br-mark svg{display:block;width:17px;height:17px}
.br-brand{font-size:12.5px;font-weight:650;letter-spacing:.005em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.br-plan{color:var(--br-sub);font-weight:500}
.br-status{display:inline-flex;align-items:center;gap:5px;flex:none;font-size:10.5px;line-height:14px;color:var(--br-sub);white-space:nowrap}
.br-status-dot{width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-state-success-primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-success-primary) 15%,transparent)}
.br-status--stale{color:var(--dsw-alias-label-primary)}
.br-status--stale .br-status-dot{background:var(--dsw-alias-state-warn-primary);box-shadow:none}
.br-balance-row{display:flex;align-items:baseline;gap:7px;min-width:0}
.br-balance-label{font-size:11px;color:var(--br-sub);flex:none}
.br-balance-value{font-size:19px;line-height:24px;font-weight:680;letter-spacing:-.015em;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.br-balance-value--muted{font-weight:560;color:var(--br-sub);font-size:15px;letter-spacing:0}
.br-card .br-bonus{font-size:10.5px;line-height:14px;color:var(--br-sub);margin-top:-3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.br-card-quotas{display:flex;flex-direction:column;gap:5px;padding-top:2px}
.br-card-quotas-label{font-size:10.5px;line-height:13px;color:var(--br-sub);letter-spacing:.02em}
.br-mini{display:flex;flex-direction:column;gap:2px;min-width:0}
.br-mini-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:11px;line-height:15px;min-width:0}
.br-mini-title{color:var(--br-sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.br-mini-percent{font-variant-numeric:tabular-nums;font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap}
.br-track{height:4px;border-radius:99px;background:var(--dsw-alias-border-l1);overflow:hidden;width:100%}
.br-fill{display:block;height:100%;border-radius:inherit;background:var(--br-accent);transition:width .35s ease}
.br-fill--warn{background:var(--dsw-alias-state-warn-primary)}
.br-fill--low{background:var(--dsw-alias-state-error-primary)}
.br-percent--warn{color:var(--dsw-alias-label-primary);font-weight:700}
.br-percent--low{color:var(--dsw-alias-state-error-primary)}
.br-card--message{gap:4px}
.br-card-message{font-size:12.5px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary);margin-top:1px;overflow-wrap:anywhere}
.br-card-hint{font-size:10.5px;line-height:14px;color:var(--br-sub);font-weight:400}
.br-card-top-chevron{display:inline-flex;color:var(--br-sub);flex:none}
.br-card-top-chevron svg{width:14px;height:14px;display:block}
.br-card--loading .br-balance-value{color:var(--br-sub)}
.br-spinner{display:inline-block;width:12px;height:12px;box-sizing:border-box;border:1.5px solid var(--dsw-alias-border-l2);border-top-color:var(--br-accent);border-radius:50%;animation:br-spin .85s linear infinite;flex:none}
.br-railBtn{appearance:none;box-sizing:border-box;margin:0;width:38px;height:38px;border-radius:11px;border:1px solid transparent;background:var(--br-accent-soft);color:var(--br-accent);display:inline-flex;align-items:center;justify-content:center;padding:0;cursor:pointer;position:relative}
.br-railBtn:hover{border-color:var(--dsw-alias-border-l2);background:var(--br-accent-soft)}
.br-railBtn svg{width:20px;height:20px;display:block}
.br-railBtn--stale::after{content:'';position:absolute;right:4px;top:4px;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-warn-primary);border:1.5px solid var(--dsw-alias-bg-base)}
.br-backdrop{position:fixed;inset:0;z-index:2147483600;background:transparent}
.br-pop{--br-sub:var(--dsw-alias-label-primary);position:fixed;z-index:2147483601;box-sizing:border-box;max-width:calc(100vw - 24px);overflow:auto;overscroll-behavior:contain;border-radius:17px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 16px 48px var(--dsw-alias-border-l2),0 2px 8px var(--dsw-alias-border-l1);padding:15px 16px 13px;font-family:inherit;font-size:13px;outline:none}
.br-pop *{box-sizing:border-box}
.br-pop-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.br-pop-kicker{display:flex;align-items:center;gap:8px;min-width:0}
.br-pop-kicker .br-mark{width:26px;height:26px;border-radius:8px;background:var(--br-accent-soft);justify-content:center}
.br-pop-kicker .br-mark svg{width:21px;height:21px}
.br-pop-title{font-size:13px;font-weight:650;letter-spacing:.01em;color:var(--dsw-alias-label-primary);white-space:nowrap}
.br-pop-sub{font-size:10.5px;color:var(--br-sub);line-height:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:250px}
.br-iconbtn{appearance:none;border:0;background:transparent;color:var(--br-sub);width:28px;height:28px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;padding:0;cursor:pointer;flex:none}
.br-iconbtn:hover{background:var(--br-hover);color:var(--dsw-alias-label-primary)}
.br-iconbtn svg{width:16px;height:16px;display:block}
.br-hero{display:flex;align-items:flex-start;gap:10px;padding:1px 0 12px;border-bottom:1px solid var(--dsw-alias-border-l1);margin-bottom:12px}
.br-hero-mark{display:flex;align-items:center;justify-content:center;flex:none;width:34px;height:34px;border-radius:10px;background:var(--br-accent-soft);color:var(--br-accent)}
.br-hero-mark svg{width:25px;height:25px;display:block}
.br-hero-main{min-width:0;flex:1}
.br-hero-line{display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0}
.br-hero-name{font-size:16px;line-height:21px;font-weight:680;letter-spacing:-.01em;overflow-wrap:anywhere}
.br-chip{display:inline-flex;align-items:center;border-radius:99px;padding:1px 7px;font-size:10px;line-height:16px;font-weight:600;color:var(--br-sub);background:var(--br-accent-soft);white-space:nowrap}
.br-hero-model{font-size:11px;line-height:16px;color:var(--br-sub);margin-top:3px;overflow-wrap:anywhere}
.br-hero-model b{font-weight:500}
.br-section{padding:0 0 12px}
.br-section:last-of-type{padding-bottom:4px}
.br-section-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;gap:8px}
.br-section-title{font-size:10.5px;line-height:15px;text-transform:uppercase;letter-spacing:.07em;color:var(--br-sub);font-weight:650}
.br-balances{display:flex;flex-direction:column;gap:1px}
.br-balance-item{display:flex;align-items:baseline;gap:8px}
.br-balance-item .br-money{font-size:23px;line-height:30px;font-weight:690;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.br-balance-item .br-currency{font-size:10.5px;color:var(--br-sub);font-weight:500}
.br-muted{font-size:11px;line-height:16px;color:var(--br-sub)}
.br-empty-strong{font-size:17px;line-height:23px;font-weight:650}
.br-bonus-line{font-size:11px;line-height:16px;color:var(--br-sub);margin-top:2px}
.br-today-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0;margin-top:3px;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;line-height:15px;color:var(--br-sub)}
.br-today-label{flex:none;white-space:nowrap}
.br-today-value{font-weight:640;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.br-today-value--muted{font-weight:500;color:var(--br-sub)}
.br-today-amount-row{display:flex;align-items:baseline;gap:7px;min-width:0}
.br-today-amount{font-size:21px;line-height:28px;font-weight:680;letter-spacing:-.015em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.br-today-amount--muted{font-size:15px;line-height:23px;font-weight:520;color:var(--br-sub);letter-spacing:0}
.br-today-currency{font-size:10.5px;line-height:15px;color:var(--br-sub);font-weight:500}
.br-today-meta{font-size:11px;line-height:16px;color:var(--br-sub);margin-top:2px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.br-today-hint{font-size:10.5px;line-height:15px;color:var(--br-sub);margin-top:3px;overflow-wrap:anywhere}
.br-window{padding:8px 0 7px}
.br-window+.br-window{border-top:1px solid var(--dsw-alias-border-l1)}
.br-window-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:5px}
.br-window-name{font-size:12px;line-height:17px;font-weight:600;min-width:0;overflow-wrap:anywhere}
.br-window-remaining{font-size:12.5px;line-height:17px;font-weight:670;font-variant-numeric:tabular-nums;white-space:nowrap}
.br-window-meta{display:flex;flex-wrap:wrap;gap:2px 10px;justify-content:space-between;margin-top:3px;font-size:10.5px;line-height:14px;color:var(--br-sub)}
.br-extra-row{display:flex;flex-wrap:wrap;gap:3px 10px;align-items:baseline;font-size:12px;line-height:17px}
.br-extra-row b{font-weight:650;font-variant-numeric:tabular-nums}
.br-warning{display:flex;gap:7px;align-items:flex-start;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:7px 9px;margin:0 0 11px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent);overflow-wrap:anywhere}
.br-warning--neutral{background:var(--dsw-alias-bg-layer-2);color:var(--br-sub)}
.br-warning svg{width:14px;height:14px;flex:none;margin-top:1px}
.br-error{display:flex;gap:10px;align-items:flex-start;padding:2px 0 12px}
.br-error-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}
.br-error-icon svg{width:18px;height:18px;display:block}
.br-error-title{font-size:13px;line-height:19px;font-weight:640;color:var(--dsw-alias-label-primary)}
.br-error-hint{font-size:11px;line-height:17px;color:var(--br-sub);margin-top:3px;overflow-wrap:anywhere}
.br-loading-box{display:flex;align-items:center;gap:9px;padding:8px 0 14px;color:var(--br-sub);font-size:12px;line-height:18px}
.br-loading-box .br-spinner{width:16px;height:16px}
.br-loading-hint{font-size:11px;line-height:17px;color:var(--br-sub);margin-top:12px}
.br-pop-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:11px;margin-top:1px}
.br-updated{font-size:10.5px;line-height:15px;color:var(--br-sub);font-variant-numeric:tabular-nums}
.br-refresh{appearance:none;display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);border-radius:8px;min-height:27px;padding:3px 9px;font:inherit;font-size:11px;line-height:16px;cursor:pointer}
.br-refresh:hover{background:var(--br-hover)}
.br-refresh:disabled{opacity:.58;cursor:default}
.br-refresh svg{width:13px;height:13px;display:block}
.br-refresh .br-spin{animation:br-spin .85s linear infinite}
.br-pop-note{font-size:10px;line-height:15px;color:var(--br-sub);margin:9px 0 0;text-wrap:pretty}
@keyframes br-spin{to{transform:rotate(360deg)}}
@keyframes br-pulse{0%,100%{opacity:.35}50%{opacity:.9}}
.br-pulse{animation:br-pulse 1.4s ease-in-out infinite}
@media (prefers-reduced-motion: reduce){.br-spinner,.br-refresh .br-spin,.br-pulse{animation:none}.br-fill{transition:none}}
.br-card-trail{display:inline-flex;align-items:center;gap:3px;flex:none}
.br-card-top-chevron--open svg{transform:rotate(90deg)}
.br-card-top-chevron svg{transition:transform .16s ease}
.br-card-quotas--primary .br-mini-head{font-size:12.5px;line-height:18px}
.br-card-quotas--primary .br-mini-title{color:var(--dsw-alias-label-primary);font-weight:600}
.br-mini--primary .br-mini-percent{font-size:19px;line-height:24px;font-weight:680;letter-spacing:-.015em}
.br-card-quotas--primary .br-track{height:5px}
.br-section--primary .br-window-remaining{font-size:14.5px;line-height:20px;font-weight:690;letter-spacing:-.01em}
.br-quota-note{font-size:11px;line-height:17px;color:var(--br-sub);padding:0 0 10px}
@media (prefers-reduced-motion: reduce){.br-card-top-chevron svg{transition:none}}
.br-sms-section{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:11px;margin-top:2px}
.br-sms-summary{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;min-width:0;flex:1}
.br-sms-summary-title{font-size:12px;font-weight:640;color:var(--dsw-alias-label-primary);margin-bottom:2px}
.br-sms-open{appearance:none;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;line-height:16px;padding:3px 9px;min-height:27px;white-space:nowrap;cursor:pointer;flex:none}
.br-sms-open:hover{background:var(--br-hover)}
.br-sms-open:focus-visible,.br-sms-primary:focus-visible,.br-input:focus-visible,.br-sms-check input:focus-visible{outline:2px solid var(--br-accent);outline-offset:2px}
.br-sms-modal{left:50%;top:50%;bottom:auto;transform:translate(-50%,-50%);width:min(484px,calc(100vw - 24px));max-height:calc(100vh - 32px);z-index:2147483601;--br-sub:var(--dsw-alias-label-secondary)}
.br-sms-modal-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:9px}
.br-sms-modal-title{font-size:16px;line-height:22px;font-weight:680;letter-spacing:-.01em;margin:0;color:var(--dsw-alias-label-primary)}
.br-sms-modal-intro{font-size:11.5px;line-height:18px;color:var(--br-sub);margin:0 0 11px}
.br-sms-form{display:flex;flex-direction:column;gap:9px}
.br-sms-field{display:flex;flex-direction:column;gap:3px;min-width:0}
.br-sms-label{font-size:11px;line-height:16px;font-weight:620;color:var(--dsw-alias-label-primary)}
.br-sms-input{width:100%;min-width:0;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;padding:6px 8px;min-height:31px}
.br-sms-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:1}
.br-sms-input:disabled{opacity:.58}
.br-sms-group{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:9px 10px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-2)}
.br-sms-group-title{font-size:11.5px;line-height:16px;font-weight:660;color:var(--dsw-alias-label-primary)}
.br-sms-check{display:flex;align-items:center;gap:6px;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-primary);cursor:pointer}
.br-sms-check input{accent-color:var(--br-accent);width:14px;height:14px;margin:0}
.br-sms-help{font-size:10.5px;line-height:16px;color:var(--br-sub);margin:0;overflow-wrap:anywhere}
.br-sms-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:4px}
.br-sms-actions-right{display:inline-flex;align-items:center;gap:7px;margin-left:auto}
.br-sms-btn{appearance:none;font:inherit;font-size:11.5px;line-height:16px;padding:5px 11px;min-height:30px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer}
.br-sms-btn:hover{background:var(--br-hover)}
.br-sms-btn:disabled{opacity:.55;cursor:default}
.br-sms-primary{background:var(--br-accent);border-color:var(--br-accent);color:var(--dsw-alias-bg-base)}
.br-sms-primary:hover{background:var(--br-accent)}
.br-sms-notice{font-size:11px;line-height:17px;margin:0 0 9px;padding:6px 8px;border-radius:8px;background:var(--br-accent-soft);color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.br-sms-notice--error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.br-sms-status{margin:9px 0 0;padding-top:9px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;line-height:17px;color:var(--br-sub);overflow-wrap:anywhere}
.br-sms-status b{color:var(--dsw-alias-label-primary);font-weight:640}
.br-sms-error-text{color:var(--dsw-alias-state-error-primary)}
`

    function readService(ctx, serviceName) {
      try {
        const direct = ctx[serviceName]
        if (direct !== undefined) return direct
        if (typeof ctx.get === 'function') return ctx.get(serviceName)
      } catch {
        // A service that is not installed simply reads as undefined.
      }
      return undefined
    }

    function localeTag(ctx) {
      try {
        const active = readService(ctx, 'locale')?.getSnapshot?.()?.active
        if (typeof active === 'string' && active) return active
      } catch {
        // Fall through to the document language.
      }
      return (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang)
        || (typeof navigator !== 'undefined' && navigator.language) || 'en'
    }

    function browserTimeZone() {
      try {
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
        return typeof timeZone === 'string' && timeZone ? timeZone : null
      } catch {
        return null
      }
    }

    function clientMetaFor(ctx) {
      const timeZone = browserTimeZone()
      try {
        const accountUi = readService(ctx, 'accountUi')
        if (accountUi && typeof accountUi.clientMetadata === 'function') {
          const meta = accountUi.clientMetadata(localeTag(ctx))
          if (meta && typeof meta === 'object') return timeZone ? { ...meta, timeZone } : meta
        }
      } catch {
        // Use a valid fallback below.
      }
      return {
        version: '0.0.0',
        locale: (typeof navigator !== 'undefined' && navigator.language) || 'en',
        timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
        ...(timeZone ? { timeZone } : {}),
      }
    }

    function sessionIdFromValue(value) {
      if (typeof value === 'string' && value.trim()) return value.trim()
      if (value && typeof value === 'object' && typeof value.sessionId === 'string' && value.sessionId.trim()) {
        return value.sessionId.trim()
      }
      return null
    }

    function sessionIdFromStorage() {
      try {
        let raw = window.localStorage.getItem('dsh.sessions.current')
        if (!raw) return null
        for (let depth = 0; depth < 2; depth += 1) {
          const parsed = JSON.parse(raw)
          if (typeof parsed === 'string') {
            raw = parsed
            continue
          }
          return sessionIdFromValue(parsed)
        }
        return sessionIdFromValue(raw)
      } catch {
        return null
      }
    }

    function getActiveSessionId(ctx) {
      try {
        const workspace = readService(ctx, 'uiWorkspace')
        const selection = workspace && workspace.selection
        if (selection && typeof selection.getSnapshot === 'function') {
          // An empty snapshot means a fresh session; do not use a stale
          // localStorage value from the previous conversation in that case.
          return sessionIdFromValue(selection.getSnapshot())
        }
      } catch {
        // Fall through to the persisted selection.
      }
      return sessionIdFromStorage()
    }

    function useActiveSessionId(ctx) {
      const [sessionId, setSessionId] = useState(() => getActiveSessionId(ctx))
      useEffect(() => {
        let stopped = false
        const check = () => {
          if (stopped) return
          let next = null
          try {
            next = getActiveSessionId(ctx)
          } catch {
            next = null
          }
          setSessionId((previous) => previous === next ? previous : next)
        }
        let unsubscribe = null
        try {
          const selection = readService(ctx, 'uiWorkspace')?.selection
          if (selection && typeof selection.subscribe === 'function') unsubscribe = selection.subscribe(check)
        } catch {
          // The short polling loop below still picks the change up.
        }
        const timer = window.setInterval(check, 1800)
        window.addEventListener('focus', check)
        window.addEventListener('storage', check)
        document.addEventListener('visibilitychange', check)
        check()
        return () => {
          stopped = true
          window.clearInterval(timer)
          window.removeEventListener('focus', check)
          window.removeEventListener('storage', check)
          document.removeEventListener('visibilitychange', check)
          try {
            if (typeof unsubscribe === 'function') unsubscribe()
            else if (unsubscribe && typeof unsubscribe.dispose === 'function') unsubscribe.dispose()
          } catch {
            // No throw from a disposal path.
          }
        }
      }, [ctx])
      return sessionId
    }

    async function fetchSnapshot(ctx, sessionId, force, signal) {
      const params = new URLSearchParams()
      if (sessionId) params.set('sessionId', sessionId)
      if (force) params.set('force', '1')
      try {
        params.set('meta', JSON.stringify(clientMetaFor(ctx)))
      } catch {
        // The host falls back to a neutral metadata object.
      }
      let response
      try {
        response = await fetch(API_PATH + '?' + params.toString(), {
          method: 'GET',
          headers: { accept: 'application/json' },
          credentials: 'same-origin',
          cache: 'no-store',
          signal,
        })
      } catch (error) {
        if (error && error.name === 'AbortError') throw error
        throw Object.assign(new Error('network'), { code: 'network' })
      }
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!payload || typeof payload !== 'object' || typeof payload.status !== 'string') {
        throw Object.assign(new Error('backend'), { code: 'backend' })
      }
      if (!response.ok && payload.status !== 'error') {
        throw Object.assign(new Error('backend'), { code: 'backend' })
      }
      return payload
    }

    async function callAlertAction(payload) {
      const controller = new AbortController()
      const timer = window.setTimeout(() => {
        try { controller.abort() } catch { /* already finished */ }
      }, SMS_REQUEST_TIMEOUT_MS)
      try {
        const response = await fetch(ALERTS_API_PATH, {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          credentials: 'same-origin',
          cache: 'no-store',
          body: JSON.stringify(payload),
          signal: controller.signal,
        })
        let result = null
        try { result = await response.json() } catch { result = null }
        if (!result || typeof result !== 'object') return { ok: false, errorCode: 'backend' }
        return result
      } catch (error) {
        if (error && error.name === 'AbortError') return { ok: false, errorCode: 'timeout' }
        return { ok: false, errorCode: 'network' }
      } finally {
        window.clearTimeout(timer)
      }
    }

    // These errors usually mean the path to the provider is temporarily down
    // (for example while a VPN changes route). Keep the last successful result
    // on screen instead of replacing it with an error card.
    const TRANSIENT_ERROR_CODES = new Set([
      'network',
      'timeout',
      'provider_unavailable',
      'service_unavailable',
      'backend',
      'internal_error',
    ])

    function isRetryableSnapshot(snapshot) {
      if (!snapshot || snapshot.status !== 'error') return false
      if (snapshot.errorCode === 'http_error') {
        const status = Number(snapshot.httpStatus)
        return status === 408 || status === 425 || status >= 500
      }
      return TRANSIENT_ERROR_CODES.has(snapshot.errorCode)
    }

    function sameSnapshotSource(previous, next) {
      return previous.kind === next.kind
        && previous.provider === next.provider
        && (previous.selection?.model ?? null) === (next.selection?.model ?? null)
    }

    /**
     * Merge one completed poll into the panel state.
     * A good prior reading survives transient failures for the same model,
     * while state.error lets the UI say it is reconnecting. Switching models or
     * receiving a non-transient error replaces the reading immediately.
     */
    function applySnapshotResult(previous, sessionId, incoming) {
      const sameSession = previous.sessionKey === sessionId
      const previousSnapshot = sameSession ? previous.snapshot : null
      if (incoming.status === 'ok') {
        return { sessionKey: sessionId, snapshot: incoming, loading: false, refreshing: false, error: null }
      }
      if (incoming.status === 'error'
        && isRetryableSnapshot(incoming)
        && previousSnapshot
        && previousSnapshot.status === 'ok'
        && sameSnapshotSource(previousSnapshot, incoming)) {
        return {
          sessionKey: sessionId,
          snapshot: previousSnapshot,
          loading: false,
          refreshing: false,
          error: incoming.errorCode,
        }
      }
      return { sessionKey: sessionId, snapshot: incoming, loading: false, refreshing: false, error: null }
    }

    function useBalanceSnapshot(ctx, sessionId) {
      const [state, setState] = useState({
        sessionKey: null,
        snapshot: null,
        loading: true,
        refreshing: false,
        error: null,
      })
      const seq = useRef(0)
      const abortRef = useRef(null)
      const busyRef = useRef(false)
      const retryableRef = useRef(false)

      const run = useCallback((force) => {
        const id = ++seq.current
        if (abortRef.current) {
          try { abortRef.current.abort() } catch { /* already finished */ }
        }
        const controller = new AbortController()
        abortRef.current = controller
        busyRef.current = true
        retryableRef.current = false
        setState((previous) => {
          const same = previous.sessionKey === sessionId
          const hasSnapshot = same && previous.snapshot !== null
          return {
            sessionKey: sessionId,
            snapshot: hasSnapshot ? previous.snapshot : null,
            loading: !hasSnapshot && (!same || !previous.error),
            refreshing: true,
            error: same ? previous.error : null,
          }
        })
        const timeout = window.setTimeout(() => {
          if (seq.current === id) {
            try { controller.abort() } catch { /* nothing to abort */ }
          }
        }, REQUEST_TIMEOUT_MS)
        fetchSnapshot(ctx, sessionId, force, controller.signal).then((snapshot) => {
          if (seq.current !== id) return
          window.clearTimeout(timeout)
          busyRef.current = false
          retryableRef.current = isRetryableSnapshot(snapshot)
          setState((previous) => applySnapshotResult(previous, sessionId, snapshot))
        }, (error) => {
          if (seq.current !== id) return
          window.clearTimeout(timeout)
          busyRef.current = false
          let code = 'network'
          if (error && error.name === 'AbortError') code = 'timeout'
          else if (error && error.code === 'backend') code = 'backend'
          else if (error && error.code === 'invalid_response') code = 'invalid_response'
          const retryable = code !== 'invalid_response'
          retryableRef.current = retryable
          setState((previous) => {
            const same = previous.sessionKey === sessionId
            return {
              sessionKey: sessionId,
              snapshot: retryable && same ? previous.snapshot : null,
              loading: false,
              refreshing: false,
              error: code,
            }
          })
        })
      }, [ctx, sessionId])

      useEffect(() => {
        run(false)
        const tick = () => {
          if (!document.hidden && !busyRef.current) run(false)
        }
        const timer = window.setInterval(tick, POLL_MS)
        const retryTick = () => {
          if (!document.hidden && !busyRef.current && retryableRef.current) run(false)
        }
        const retryTimer = window.setInterval(retryTick, RETRY_MS)
        const onVisible = () => {
          if (!document.hidden && !busyRef.current) run(false)
        }
        const onOnline = () => {
          if (busyRef.current) return
          run(false)
        }
        document.addEventListener('visibilitychange', onVisible)
        window.addEventListener('focus', onVisible)
        window.addEventListener('online', onOnline)
        return () => {
          window.clearInterval(timer)
          window.clearInterval(retryTimer)
          document.removeEventListener('visibilitychange', onVisible)
          window.removeEventListener('focus', onVisible)
          window.removeEventListener('online', onOnline)
          seq.current += 1
          busyRef.current = false
          retryableRef.current = false
          if (abortRef.current) {
            try { abortRef.current.abort() } catch { /* already finished */ }
          }
        }
      }, [run])

      const refresh = useCallback(() => {
        if (busyRef.current) return
        run(true)
      }, [run])

      const setAlerts = useCallback((alerts) => {
        setState((previous) => previous.snapshot
          ? { ...previous, snapshot: { ...previous.snapshot, alerts } }
          : previous)
      }, [])

      return { state, refresh, setAlerts }
    }

    // ---------- formatting helpers ----------

    function errorKey(code) {
      return ERROR_KEYS[code] || 'errUnknown'
    }

    function errorTitle(code, t) {
      return t(errorKey(code))
    }

    function errorHint(code, kind, t) {
      if (code === 'no_credentials') return t(KIND_HINTS[kind] || 'hintGeneric')
      if (code === 'provider_unavailable') return t('hintGeneric')
      if (code === 'http_error') return t('hintGeneric')
      return t(CODE_HINTS[code] || 'hintGeneric')
    }

    function shortError(code, t) {
      if (code === 'no_credentials') return t('notConnected')
      if (code === 'unsupported_provider') return t('unsupportedShort')
      if (code === 'no_active_provider') return t('waitingModel')
      if (code === 'rate_limited') return t('rateLimitedShort')
      return t('temporarilyUnavailable')
    }

    function brandKey(kind) {
      return KIND_BRAND[kind] || null
    }

    function brandName(kind, t) {
      return KIND_BRAND[kind] ? t(KIND_BRAND[kind]) : t('title')
    }

    function accentClass(kind) {
      return 'br-kind-' + (KIND_BRAND[kind] ? kind : 'other')
    }

    function prettyPlan(plan) {
      if (typeof plan !== 'string' || !plan.trim()) return ''
      const normalized = plan.trim().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ')
      return normalized.charAt(0).toUpperCase() + normalized.slice(1)
    }

    function formatMoney(amount, currency, tag) {
      const numeric = Number(amount)
      if (!Number.isFinite(numeric)) return String(amount)
      try {
        return new Intl.NumberFormat(tag || 'en', {
          style: 'currency',
          currency: currency || 'USD',
          currencyDisplay: 'narrowSymbol',
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(numeric)
      } catch {
        return (currency || '') + ' ' + amount
      }
    }

    function formatUsageCount(value, tag) {
      const numeric = Number(value)
      if (!Number.isFinite(numeric)) return String(value)
      try {
        return new Intl.NumberFormat(tag || 'en', {
          notation: 'compact',
          maximumFractionDigits: 1,
        }).format(numeric)
      } catch {
        return String(value)
      }
    }

    function todayUsageText(snapshot, t, tag) {
      const usage = snapshot?.todayUsage
      if (!usage || usage.status !== 'ok') return '—'
      return formatMoney(usage.amount, usage.currency, tag)
    }

    function todayUsageHint(usage, t) {
      return usage?.errorCode === 'no_credentials' ? t('todayUsageNeedsLogin') : t('todayUsageUnavailable')
    }

    function todayUsageMeta(usage, t, tag) {
      if (!usage || usage.status !== 'ok') return ''
      return t('todayUsageMeta', {
        tokens: formatUsageCount(usage.tokens, tag),
        requests: formatUsageCount(usage.requests, tag),
      })
    }

    function smsMissingText(alerts, t) {
      const missing = alerts?.sms?.enabled !== false && Array.isArray(alerts?.missing) ? [...alerts.missing] : []
      if (alerts?.push?.enabled === true && Array.isArray(alerts.push.missing)) {
        for (const field of alerts.push.missing) {
          if (!missing.includes(field)) missing.push(field)
        }
      }
      if (alerts?.email?.enabled === true && Array.isArray(alerts.email.missing)) {
        for (const field of alerts.email.missing) {
          if (!missing.includes(field)) missing.push(field)
        }
      }
      return missing.map((field) => ALERT_FIELD_KEYS[field] ? t(ALERT_FIELD_KEYS[field]) : field).join(t('smsListSep'))
    }

    function smsSummaryText(alerts, t, tag) {
      if (!alerts) return t('smsNotLoaded')
      if (!alerts.configured) return t('smsNotSet')
      if (alerts.enabled === false) return t('smsOff')
      const push = alerts.push
      const emailReady = alerts.emailReady === true || (alerts.emailReady === undefined && alerts.email?.ready === true)
      const smsReady = alerts.smsReady === true
        || (alerts.smsReady === undefined && alerts.ready === true && !push)
      const threshold = formatMoney(alerts.threshold || '5.00', 'CNY', tag)
      if (smsReady || push?.ready === true || emailReady) {
        if (smsReady && !push && !emailReady) return t('smsReady', { threshold, phone: alerts.phoneMasked || '—' })
        const channels = []
        if (emailReady) channels.push(t('emailSummary', { address: alerts.email?.addressMasked || '—' }))
        if (smsReady) channels.push(t('smsChannelSummary', { phone: alerts.phoneMasked || '—' }))
        if (push?.ready === true) channels.push(t(push.channel === 'qq' ? 'pushQqSummary' : 'pushWechatSummary'))
        return t('alertsReady', { threshold, channels: channels.join(t('smsListSep')) })
      }
      const fields = smsMissingText(alerts, t)
      return fields ? t('smsIncomplete', { fields }) : t('smsNoChannels')
    }

    function smsDeliveryText(alerts, t, tag) {
      const last = alerts?.lastDelivery
      if (!last) return t('smsNeverDelivered')
      let time = ''
      try {
        time = new Intl.DateTimeFormat(tag || 'en', {
          month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
        }).format(new Date(last.at))
      } catch {
        time = new Date(last.at).toLocaleString()
      }
      if (last.channel === 'email') {
        return last.ok === true
          ? t('emailLastOk', { time })
          : t('emailLastFailed', { time, code: last.errorCode || 'unknown' })
      }
      const channel = last.channel === 'qq'
        ? t('pushQqSummary')
        : last.channel === 'wechat' ? t('pushWechatSummary') : ''
      if (last.ok === true) {
        return channel ? t('pushLastOk', { time, channel }) : t('smsLastOk', { time })
      }
      return channel
        ? t('pushLastFailed', { time, code: last.errorCode || 'unknown', channel })
        : t('smsLastFailed', { time, code: last.errorCode || 'unknown' })
    }

    function smsErrorText(result, t) {
      const code = typeof result?.errorCode === 'string' && result.errorCode ? result.errorCode : 'unknown'
      if (ALERT_ERROR_KEYS[code]) return t(ALERT_ERROR_KEYS[code])
      if (code.startsWith('aliyun_')) return t('smsProviderRejected', { code: code.slice(7) })
      if (code.startsWith('pushplus_')) return t('pushProviderRejected', { code: code.slice(9) })
      if (code.startsWith('smtp_')) {
        const smtp = {
          smtp_auth: 'emailAuthFailed',
          smtp_recipient: 'emailRecipientRejected',
          smtp_sender: 'emailSenderRejected',
          smtp_tls: 'emailTlsFailed',
          smtp_network: 'emailNetworkError',
          smtp_timeout: 'emailTimeout',
          smtp_invalid_config: 'emailInvalid',
          smtp_protocol: 'emailProtocolError',
          smtp_rejected: 'emailMessageRejected',
        }
        if (smtp[code]) return t(smtp[code])
        return t('emailProviderRejected', { code: code.slice(5) })
      }
      return t('smsRequestFailed', { code })
    }

    function percent(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return 0
      return Math.max(0, Math.min(100, Math.round(value)))
    }

    function toneForRemaining(remaining) {
      if (remaining <= 10) return 'low'
      if (remaining <= 30) return 'warn'
      return 'ok'
    }

    function windowLabel(window, t) {
      const categoryKey = CATEGORY_LABELS[window.category]
      let label = categoryKey ? t(categoryKey) : null
      if (!label && window.rawKind) {
        label = String(window.rawKind).replace(/[_\-]+/g, ' ')
      }
      if (!label) label = t('windowOther')
      if (typeof window.scope === 'string' && window.scope.trim()) return window.scope.trim() + ' · ' + label
      return label
    }

    function sortedWindows(windows) {
      const rank = { five_hour: 0, weekly: 1, monthly: 2, spend: 3, code_review: 4, other: 5 }
      return windows.map((window, index) => ({ window, index })).sort((a, b) => {
        const difference = (rank[a.window.category] ?? 5) - (rank[b.window.category] ?? 5)
        return difference || a.index - b.index
      }).map((entry) => entry.window)
    }

    function topWindows(snapshot) {
      return sortedWindows(Array.isArray(snapshot.windows) ? snapshot.windows : []).slice(0, 2)
    }

    function resetLabel(resetsAt, t, tag) {
      if (typeof resetsAt !== 'string' || !resetsAt) return null
      const time = Date.parse(resetsAt)
      if (!Number.isFinite(time)) return null
      if (time <= Date.now()) return t('resetSoon')
      try {
        const formatted = new Intl.DateTimeFormat(tag || 'en', {
          month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
        }).format(new Date(time))
        return t('resetsAt', { time: formatted })
      } catch {
        return t('resetsAt', { time: new Date(time).toISOString().slice(0, 16).replace('T', ' ') })
      }
    }

    function formatUpdatedAt(fetchedAt, t, tag) {
      if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt)) return ''
      try {
        return t('updatedAt', {
          time: new Intl.DateTimeFormat(tag || 'en', {
            hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
          }).format(new Date(fetchedAt)),
        })
      } catch {
        return t('updatedAt', { time: new Date(fetchedAt).toLocaleTimeString() })
      }
    }

    function balanceText(snapshot, t, tag) {
      if (Array.isArray(snapshot.balances) && snapshot.balances.length) {
        return snapshot.balances.map((balance) => formatMoney(balance.amount, balance.currency, tag)).join(' · ')
      }
      if (snapshot.kind === 'chatgpt' && snapshot.credits) {
        if (snapshot.credits.unlimited === true) return t('unlimited')
        if (snapshot.credits.hasCredits === false) return t('noCredits')
      }
      return '—'
    }

    function bonusText(snapshot, t, tag) {
      const extras = Array.isArray(snapshot.bonusBalances) ? snapshot.bonusBalances : []
      if (!extras.length) return ''
      return t('bonus', {
        amount: extras.map((entry) => formatMoney(entry.amount, entry.currency, tag)).join(' · '),
      })
    }

    function hasRealBalance(snapshot) {
      if (Array.isArray(snapshot.balances) && snapshot.balances.length) return true
      if (snapshot.kind === 'chatgpt' && snapshot.credits) {
        if (snapshot.credits.unlimited === true) return true
        const balance = snapshot.credits.balance
        return typeof balance === 'number' || (typeof balance === 'string' && balance.trim() !== '')
      }
      return false
    }

    function hasQuotaFirst(snapshot) {
      return topWindows(snapshot).length > 0 && !hasRealBalance(snapshot)
    }

    function headerStatusKey(state) {
      const snapshot = state.snapshot
      if (!snapshot) return state.loading || state.refreshing ? 'loading' : 'temporarilyUnavailable'
      if (snapshot.status !== 'ok') return 'temporarilyUnavailable'
      if (state.error) return 'stale'
      if (state.refreshing) return 'refreshing'
      return 'live'
    }

    function summaryAria(snapshot, state, t, tag) {
      if (!snapshot) {
        if (state.error) return t('title') + ' · ' + errorTitle(state.error, t)
        return t('title') + ' · ' + t('loading')
      }
      if (snapshot.status !== 'ok') {
        return brandName(snapshot.kind, t) + ' · ' + errorTitle(snapshot.errorCode, t)
      }
      const pieces = [brandName(snapshot.kind, t)]
      if (hasRealBalance(snapshot)) {
        pieces.push(t('balance') + ' ' + balanceText(snapshot, t, tag))
      } else if (snapshot.kind === 'chatgpt' && snapshot.credits?.hasCredits === false) {
        pieces.push(t('noCredits'))
      }
      if (snapshot.kind === 'deepseek') {
        pieces.push(t('todaySpend') + ' ' + todayUsageText(snapshot, t, tag))
      }
      for (const window of topWindows(snapshot)) {
        pieces.push(windowLabel(window, t) + ' ' + t('remaining', { percent: percent(window.remainingPercent) }))
      }
      return pieces.join(' · ')
    }

    // ---------- icons ----------

    function RadarIcon() {
      return h('svg', { viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('circle', { cx: '18', cy: '18', r: '13', stroke: 'currentColor', strokeWidth: '1.5', opacity: '0.24' }),
        h('circle', { cx: '18', cy: '18', r: '7.2', stroke: 'currentColor', strokeWidth: '1.8', opacity: '0.68' }),
        h('path', { d: 'M18 18 26.2 9.8', stroke: 'currentColor', strokeWidth: '2', strokeLinecap: 'round' }),
        h('circle', { cx: '18', cy: '18', r: '2.7', fill: 'currentColor' }))
    }

    function ChevronIcon() {
      return h('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'm9 5 7 7-7 7', stroke: 'currentColor', strokeWidth: '2', strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function CloseIcon() {
      return h('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'M6 6 18 18M18 6 6 18', stroke: 'currentColor', strokeWidth: '1.9', strokeLinecap: 'round' }))
    }

    function RefreshIcon() {
      return h('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'M20 11a8.2 8.2 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8.2 8.2 0 0 0 14.3 4.9L20 16M20 20v-4h-4', stroke: 'currentColor', strokeWidth: '1.8', strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function AlertIcon() {
      return h('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('circle', { cx: '12', cy: '12', r: '8.5', stroke: 'currentColor', strokeWidth: '1.7' }),
        h('path', { d: 'M12 7.6v5.2', stroke: 'currentColor', strokeWidth: '1.9', strokeLinecap: 'round' }),
        h('circle', { cx: '12', cy: '16.2', r: '1.05', fill: 'currentColor' }))
    }

    function Spinner() {
      return h('span', { className: 'br-spinner', 'aria-hidden': 'true' })
    }

    function BrandMark({ kind }) {
      return h('span', { className: 'br-mark' }, RadarIcon())
    }

    // ---------- view pieces ----------

    function CardTop({ snapshot, stateError, t, kind, open }) {
      const plan = prettyPlan(snapshot?.plan)
      return h('div', { className: 'br-card-head' },
        h('span', { className: 'br-id' },
          h(BrandMark, { kind }),
          h('span', { className: 'br-brand' },
            snapshot ? brandName(kind, t) : t('title'),
            plan ? h('span', { className: 'br-plan' }, ' · ' + plan) : null)),
        h('span', { className: 'br-card-trail' },
          stateError
            ? h('span', { className: 'br-status br-status--stale' },
              h('span', { className: 'br-status-dot' }),
              t('stale'))
            : snapshot
              ? h('span', { className: 'br-status' },
                h('span', { className: 'br-status-dot' }),
                t('live'))
              : null,
          h('span', { className: 'br-card-top-chevron' + (open ? ' br-card-top-chevron--open' : '') }, ChevronIcon())))
    }

    function CardQuota({ window, t, tag, primary }) {
      const remaining = percent(window.remainingPercent)
      const tone = toneForRemaining(remaining)
      return h('div', { className: 'br-mini' + (primary ? ' br-mini--primary' : '') },
        h('div', { className: 'br-mini-head' },
          h('span', { className: 'br-mini-title' }, windowLabel(window, t)),
          h('span', { className: 'br-mini-percent' + (tone === 'warn' ? ' br-percent--warn' : tone === 'low' ? ' br-percent--low' : '') },
            t('remaining', { percent: remaining }))),
        h('span', {
          className: 'br-track',
          role: 'progressbar',
          'aria-label': windowLabel(window, t),
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': remaining,
          'aria-valuetext': t('remaining', { percent: remaining }),
        }, h('span', { className: 'br-fill' + (tone === 'warn' ? ' br-fill--warn' : tone === 'low' ? ' br-fill--low' : ''), style: { width: remaining + '%' } })))
    }

    function CardOk({ snapshot, stateError, t, tag, wide, buttonRef, open, toggle }) {
      const kind = snapshot.kind || 'other'
      const quotas = topWindows(snapshot)
      const displayBalance = balanceText(snapshot, t, tag)
      const realBalance = hasRealBalance(snapshot)
      const quotaFirst = hasQuotaFirst(snapshot)
      const extras = bonusText(snapshot, t, tag)
      const aria = summaryAria(snapshot, { error: stateError }, t, tag)
      const balanceRow = h('div', { className: 'br-balance-row' },
        h('span', { className: 'br-balance-label' }, t('balance')),
        h('span', { className: 'br-balance-value' + (realBalance ? '' : ' br-balance-value--muted') }, displayBalance))
      const quotaBlock = quotas.length
        ? h('div', { className: 'br-card-quotas' + (quotaFirst ? ' br-card-quotas--primary' : '') },
          h('div', { className: 'br-card-quotas-label' }, t('quota')),
          quotas.map((window, index) => h(CardQuota, {
            key: String(window.id || index), window, t, tag, primary: quotaFirst,
          })))
        : null
      const creditsNote = quotaFirst && snapshot.kind === 'chatgpt' && snapshot.credits?.hasCredits === false
        ? h('div', { className: 'br-card-hint' }, t('noCredits'))
        : null
      const usage = snapshot.todayUsage
      const todayUsageRow = snapshot.kind === 'deepseek'
        ? h('div', {
          className: 'br-today-row',
          title: usage?.status === 'ok' ? t('todayUsageNote') : todayUsageHint(usage, t),
        },
        h('span', { className: 'br-today-label' }, t('todaySpend')),
        h('span', { className: 'br-today-value' + (usage?.status === 'ok' ? '' : ' br-today-value--muted') },
          todayUsageText(snapshot, t, tag)))
        : null
      return h('button', {
        ref: buttonRef,
        type: 'button',
        className: 'br-card br-card--ok ' + accentClass(kind),
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        'aria-label': aria,
        title: aria,
        onClick: toggle,
      },
      h(CardTop, { snapshot, stateError, t, kind, open }),
      quotaFirst ? quotaBlock : balanceRow,
      quotaFirst ? null : extras ? h('div', { className: 'br-bonus' }, extras) : null,
      todayUsageRow,
      quotaFirst ? creditsNote : quotaBlock,
      snapshot.accountAvailable === false
        ? h('div', { className: 'br-card-hint' }, t('accountUnavailable'))
        : null)
    }

    function CardMessage({ loading, error, t, buttonRef, open, toggle }) {
      let message
      if (loading) message = t('loading')
      else if (error) message = shortError(error, t)
      else message = t('errUnknown')
      return h('button', {
        ref: buttonRef,
        type: 'button',
        className: 'br-card br-card--message',
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        'aria-label': t('title') + ' · ' + (loading ? t('loading') : errorTitle(error || 'errUnknown', t)),
        title: t('title') + ' · ' + message,
        onClick: toggle,
      },
      h('div', { className: 'br-card-head' },
        h('span', { className: 'br-id' },
          h(BrandMark, { kind: 'other' }),
          h('span', { className: 'br-brand' }, t('title'))),
        loading
          ? h('span', { className: 'br-status' }, h(Spinner))
          : h('span', { className: 'br-card-top-chevron' }, ChevronIcon())),
      h('div', { className: 'br-card-message' + (loading ? ' br-pulse' : '') }, message),
      h('div', { className: 'br-card-hint' }, loading ? t('firstLoadHint') : t('viewDetails')))
    }

    function CardBlank({ snapshot, t, tag, buttonRef, open, toggle }) {
      const kind = snapshot.kind || 'other'
      const code = snapshot.errorCode || 'errUnknown'
      return h('button', {
        ref: buttonRef,
        type: 'button',
        className: 'br-card br-card--message ' + accentClass(kind),
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        'aria-label': brandName(kind, t) + ' · ' + errorTitle(code, t),
        title: brandName(kind, t) + ' · ' + errorTitle(code, t),
        onClick: toggle,
      },
      h('div', { className: 'br-card-head' },
        h('span', { className: 'br-id' },
          h(BrandMark, { kind }),
          h('span', { className: 'br-brand' }, brandName(kind, t))),
        h('span', { className: 'br-card-top-chevron' }, ChevronIcon())),
      h('div', { className: 'br-card-message' }, shortError(snapshot.errorCode, t)),
      h('div', { className: 'br-card-hint' }, t('viewDetails')))
    }

    function ErrorBlock({ code, kind, t }) {
      return h('div', { className: 'br-error' },
        h('span', { className: 'br-error-icon' }, AlertIcon()),
        h('div', null,
          h('div', { className: 'br-error-title' }, errorTitle(code, t)),
          h('div', { className: 'br-error-hint' }, errorHint(code, kind, t))))
    }

    function DetailWindow({ window, t, tag }) {
      const remaining = percent(window.remainingPercent)
      const used = percent(window.usedPercent)
      const tone = toneForRemaining(remaining)
      const reset = resetLabel(window.resetsAt, t, tag)
      const label = windowLabel(window, t)
      return h('div', { className: 'br-window' },
        h('div', { className: 'br-window-head' },
          h('span', { className: 'br-window-name' }, label),
          h('span', { className: 'br-window-remaining' + (tone === 'warn' ? ' br-percent--warn' : tone === 'low' ? ' br-percent--low' : '') },
            t('remaining', { percent: remaining }))),
        h('div', {
          className: 'br-track',
          role: 'progressbar',
          'aria-label': label,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': remaining,
          'aria-valuetext': t('remaining', { percent: remaining }),
        }, h('span', { className: 'br-fill' + (tone === 'warn' ? ' br-fill--warn' : tone === 'low' ? ' br-fill--low' : ''), style: { width: remaining + '%' } })),
        h('div', { className: 'br-window-meta' },
          h('span', null, t('used', { percent: used })),
          reset ? h('span', null, reset) : null))
    }

    function ExtraUsage({ spend, t, tag }) {
      if (!spend || typeof spend !== 'object') return null
      let value = ''
      if (spend.enabled === false) value = t('extraUsageOff')
      else if (typeof spend.used === 'number' && typeof spend.limit === 'number') {
        value = t('extraUsageValue', {
          used: formatMoney(spend.used, spend.currency, tag),
          limit: formatMoney(spend.limit, spend.currency, tag),
        })
      } else if (typeof spend.used === 'number') {
        value = t('extraUsageUsed', { amount: formatMoney(spend.used, spend.currency, tag) })
      } else if (typeof spend.utilization === 'number') {
        value = t('extraUsagePercent', { percent: percent(spend.utilization) })
      } else value = t('notProvided')
      return h('section', { className: 'br-section' },
        h('div', { className: 'br-section-head' },
          h('span', { className: 'br-section-title' }, t('extraUsage'))),
        h('div', { className: 'br-extra-row' }, h('b', null, value)))
    }

    function TodayUsage({ usage, t, tag }) {
      const ok = usage?.status === 'ok'
      return h('section', { className: 'br-section' },
        h('div', { className: 'br-section-head' },
          h('span', { className: 'br-section-title' }, t('todaySpend'))),
        h('div', { className: 'br-today-amount-row' },
          h('span', { className: 'br-today-amount' + (ok ? '' : ' br-today-amount--muted') },
            ok ? formatMoney(usage.amount, usage.currency, tag) : '—'),
          ok ? h('span', { className: 'br-today-currency' }, usage.currency) : null),
        ok ? h('div', { className: 'br-today-meta' }, todayUsageMeta(usage, t, tag)) : null,
        h('div', { className: 'br-today-hint' }, ok ? t('todayUsageNote') : todayUsageHint(usage, t)))
    }

    function SmsAlertSection({ alerts, t, tag, onOpen }) {
      return h('section', { className: 'br-sms-section' },
        h('div', { className: 'br-sms-summary' },
          h('div', { className: 'br-sms-summary-title' }, t('smsTitle')),
          smsSummaryText(alerts, t, tag)),
        h('button', { type: 'button', className: 'br-sms-open', onClick: onOpen }, t('smsManage')))
    }

    function nextSmtpEncryptionState(previous, encryption) {
      const next = { ...previous, smtpEncryption: encryption }
      const port = String(previous.smtpPort || '').trim()
      if (previous.smtpEncryption === 'ssl' && encryption === 'starttls' && port === '465') next.smtpPort = '587'
      if (previous.smtpEncryption === 'starttls' && encryption === 'ssl' && port === '587') next.smtpPort = '465'
      return next
    }

    function SmsSettingsDialog({ alerts, t, tag, onClose, onChanged }) {
      const [status, setStatus] = useState(alerts || null)
      const current = status || alerts || null
      const [form, setForm] = useState(() => ({
        emailEnabled: alerts?.email?.enabled === true
          || (alerts?.email?.configured !== true && alerts?.configured !== true),
        emailTo: '',
        smtpHost: alerts?.email?.host || '',
        smtpPort: String(alerts?.email?.port || 465),
        smtpEncryption: alerts?.email?.encryption || 'ssl',
        smtpUser: '',
        smtpPassword: '',
        phone: '',
        threshold: alerts?.threshold || '5.00',
        enabled: alerts?.enabled !== false,
        smsEnabled: alerts?.sms?.enabled !== false,
        accessKeyId: '',
        accessKeySecret: '',
        signName: '',
        templateCode: '',
        pushEnabled: alerts?.push?.enabled === true,
        pushChannel: alerts?.push?.channel === 'qq' ? 'qq' : 'wechat',
        pushplusToken: '',
      }))
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState(null)
      const firstFieldRef = useRef(null)

      useEffect(() => {
        const focusTimer = window.setTimeout(() => {
          try { firstFieldRef.current && firstFieldRef.current.focus({ preventScroll: true }) } catch { /* best effort */ }
        }, 0)
        const onKeyDown = (event) => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          window.clearTimeout(focusTimer)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [busy, onClose])

      const fieldSaved = (name) => Boolean(current && Array.isArray(current.missing) && !current.missing.includes(name))
      const fieldPlaceholder = (name) => fieldSaved(name) ? t('smsFieldSaved') : ''
      const setField = (name) => (event) => {
        const value = event.target.value
        setForm((previous) => ({ ...previous, [name]: value }))
      }
      const setEncryption = (event) => {
        const encryption = event.target.value
        setForm((previous) => nextSmtpEncryptionState(previous, encryption))
      }

      async function save() {
        if (busy) return
        setBusy('save')
        setNotice(null)
        const settings = {
          enabled: form.enabled,
          smsEnabled: form.smsEnabled,
          threshold: form.threshold.trim(),
          emailEnabled: form.emailEnabled && (
            Boolean(form.emailTo.trim()) || current?.email?.configured === true
          ),
          pushEnabled: form.pushEnabled,
          pushChannel: form.pushChannel,
        }
        if (form.emailTo.trim()) settings.emailTo = form.emailTo.trim()
        if (form.smtpHost.trim()) settings.smtpHost = form.smtpHost.trim()
        if (form.smtpPort.trim()) settings.smtpPort = form.smtpPort.trim()
        settings.smtpEncryption = form.smtpEncryption
        if (form.smtpUser.trim()) settings.smtpUser = form.smtpUser.trim()
        if (form.smtpPassword.trim()) settings.smtpPassword = form.smtpPassword
        if (form.phone.trim()) settings.phone = form.phone.trim()
        if (form.pushplusToken.trim()) settings.pushplusToken = form.pushplusToken.trim()
        for (const name of ['accessKeyId', 'accessKeySecret', 'signName', 'templateCode']) {
          if (form[name].trim()) settings[name] = form[name].trim()
        }
        const result = await callAlertAction({ action: 'save', settings })
        if (result.ok && result.alerts) {
          setStatus(result.alerts)
          onChanged(result.alerts)
          setForm((previous) => ({
            ...previous,
            emailEnabled: result.alerts.email?.enabled === true,
            emailTo: '',
            smtpHost: result.alerts.email?.host || '',
            smtpPort: String(result.alerts.email?.port || 465),
            smtpEncryption: result.alerts.email?.encryption || 'ssl',
            smtpUser: '',
            smtpPassword: '',
            phone: '',
            threshold: result.alerts.threshold || previous.threshold,
            enabled: result.alerts.enabled !== false,
            smsEnabled: result.alerts.sms?.enabled !== false,
            accessKeyId: '',
            accessKeySecret: '',
            signName: '',
            templateCode: '',
            pushEnabled: result.alerts.push?.enabled === true,
            pushChannel: result.alerts.push?.channel === 'qq' ? 'qq' : 'wechat',
            pushplusToken: '',
          }))
          setNotice({ kind: 'ok', text: t('smsSaved') })
        } else {
          setNotice({ kind: 'error', text: smsErrorText(result, t) })
        }
        setBusy('')
      }

      async function test(channel = 'aliyun') {
        if (busy) return
        const busyKey = channel === 'email' ? 'test-email' : channel === 'pushplus' ? 'test-push' : 'test-sms'
        const okKey = channel === 'email' ? 'smsEmailTestSent' : channel === 'pushplus' ? 'smsPushTestSent' : 'smsTestSent'
        setBusy(busyKey)
        setNotice(null)
        const result = await callAlertAction({ action: 'test', channel })
        if (result.alerts) {
          setStatus(result.alerts)
          onChanged(result.alerts)
        }
        setNotice(result.ok
          ? { kind: 'ok', text: t(okKey) }
          : { kind: 'error', text: smsErrorText(result, t) })
        setBusy('')
      }

      const closeIfIdle = () => { if (!busy) onClose() }
      const phonePlaceholder = current?.phoneMasked
        ? t('smsPhoneSaved', { phone: current.phoneMasked })
        : t('smsPhonePlaceholder')
      const summaryLine = current?.configured ? smsSummaryText(current, t, tag) : t('smsNotSetShort')
      const smsReady = current?.smsReady === true
        || (current?.smsReady === undefined && current?.ready === true && !current?.push)
      const pushReady = current?.push?.ready === true
      const emailReady = current?.email?.ready === true

      const textField = (name, labelKey, type, placeholder, ref) => h('label', { className: 'br-sms-field' },
        h('span', { className: 'br-sms-label' }, t(labelKey)),
        h('input', {
          ref: ref || undefined,
          className: 'br-sms-input',
          name,
          type: type || 'text',
          autoComplete: name === 'phone' ? 'tel' : 'off',
          spellCheck: false,
          value: form[name],
          placeholder: placeholder || '',
          disabled: Boolean(busy),
          onChange: setField(name),
        }))

      return ReactDOM.createPortal(
        h(React.Fragment, null,
          h('div', { className: 'br-backdrop', onMouseDown: (event) => { if (event.button === 0) closeIfIdle() } }),
          h('section', {
            className: 'br-pop br-sms-modal',
            role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'br-sms-title', tabIndex: -1,
          },
          h('div', { className: 'br-sms-modal-head' },
            h('h2', { className: 'br-sms-modal-title', id: 'br-sms-title' }, t('smsPromptTitle')),
            h('button', {
              type: 'button', className: 'br-iconbtn', 'aria-label': t('close'), title: t('close'),
              disabled: Boolean(busy), onClick: closeIfIdle,
            }, CloseIcon())),
          h('p', { className: 'br-sms-modal-intro' },
            current?.configured ? t('smsEditIntro') : t('smsPromptIntro')),
          notice ? h('div', {
            className: 'br-sms-notice' + (notice.kind === 'error' ? ' br-sms-notice--error' : ''),
            role: 'status',
          }, notice.text) : null,
          h('form', { className: 'br-sms-form', onSubmit: (event) => { event.preventDefault(); void save() } },
            textField('phone', 'smsPhone', 'tel', phonePlaceholder),
            textField('threshold', 'smsThreshold', 'text', '5.00'),
            h('p', { className: 'br-sms-help' }, t('smsThresholdHint')),
            h('label', { className: 'br-sms-check' },
              h('input', {
                type: 'checkbox', checked: form.enabled, disabled: Boolean(busy),
                onChange: (event) => { const checked = event.target.checked; setForm((previous) => ({ ...previous, enabled: checked })) },
              }),
              t('smsEnabled')),
            h('div', { className: 'br-sms-group' },
              h('div', { className: 'br-sms-group-title' }, t('smsEmailTitle')),
              h('p', { className: 'br-sms-help' }, t('smsEmailNote')),
              h('label', { className: 'br-sms-check' },
                h('input', {
                  type: 'checkbox', checked: form.emailEnabled, disabled: Boolean(busy),
                  onChange: (event) => { const checked = event.target.checked; setForm((previous) => ({ ...previous, emailEnabled: checked })) },
                }),
                t('smsEmailEnabled')),
              textField('emailTo', 'smsEmailTo', 'email',
                current?.email?.configured ? t('smsEmailSaved', { address: current.email.addressMasked || '—' }) : t('smsEmailToPlaceholder'),
                firstFieldRef),
              textField('smtpHost', 'smtpHost', 'text', t('smtpHostPlaceholder')),
              textField('smtpPort', 'smtpPort', 'text', '465'),
              h('label', { className: 'br-sms-field' },
                h('span', { className: 'br-sms-label' }, t('smtpEncryption')),
                h('select', {
                  className: 'br-sms-input', name: 'smtpEncryption', value: form.smtpEncryption,
                  disabled: Boolean(busy), onChange: setEncryption,
                },
                h('option', { value: 'ssl' }, t('smtpEncryptionSsl')),
                h('option', { value: 'starttls' }, t('smtpEncryptionStarttls')))),
              textField('smtpUser', 'smtpUser', 'email',
                current?.email?.configured ? t('smsEmailSaved', { address: current.email.userMasked || '—' }) : t('smtpUserPlaceholder')),
              textField('smtpPassword', 'smtpPassword', 'password',
                current?.email?.configured ? t('smsFieldSaved') : t('smtpPasswordPlaceholder')),
              h('button', {
                type: 'button', className: 'br-sms-btn', disabled: Boolean(busy) || !emailReady,
                onClick: () => void test('email'),
              }, t(busy === 'test-email' ? 'smsEmailTesting' : 'smsEmailTest'))),
            h('div', { className: 'br-sms-group' },
              h('div', { className: 'br-sms-group-title' }, t('smsAliyunTitle')),
              h('p', { className: 'br-sms-help' }, t('smsAliyunNote')),
              h('label', { className: 'br-sms-check' },
                h('input', {
                  type: 'checkbox', checked: form.smsEnabled, disabled: Boolean(busy),
                  onChange: (event) => { const checked = event.target.checked; setForm((previous) => ({ ...previous, smsEnabled: checked })) },
                }),
                t('smsAliyunEnabled')),
              textField('accessKeyId', 'smsAccessKeyId', 'text', fieldPlaceholder('accessKeyId')),
              textField('accessKeySecret', 'smsAccessKeySecret', 'password', fieldPlaceholder('accessKeySecret')),
              textField('signName', 'smsSignName', 'text', fieldPlaceholder('signName')),
              textField('templateCode', 'smsTemplateCode', 'text', fieldPlaceholder('templateCode')),
              h('button', {
                type: 'button', className: 'br-sms-btn', disabled: Boolean(busy) || !smsReady,
                onClick: () => void test('aliyun'),
              }, t(busy === 'test-sms' ? 'smsTesting' : 'smsTest'))),
            h('div', { className: 'br-sms-group' },
              h('div', { className: 'br-sms-group-title' }, t('smsPushTitle')),
              h('p', { className: 'br-sms-help' }, t('smsPushNote')),
              h('label', { className: 'br-sms-check' },
                h('input', {
                  type: 'checkbox', checked: form.pushEnabled, disabled: Boolean(busy),
                  onChange: (event) => { const checked = event.target.checked; setForm((previous) => ({ ...previous, pushEnabled: checked })) },
                }),
                t('smsPushEnabled')),
              h('label', { className: 'br-sms-field' },
                h('span', { className: 'br-sms-label' }, t('smsPushChannel')),
                h('select', {
                  className: 'br-sms-input', name: 'pushChannel', value: form.pushChannel,
                  disabled: Boolean(busy), onChange: setField('pushChannel'),
                },
                h('option', { value: 'wechat' }, t('smsPushChannelWechat')),
                h('option', { value: 'qq' }, t('smsPushChannelQq')))),
              textField('pushplusToken', 'smsPushToken', 'password',
                current?.push?.configured ? t('smsFieldSaved') : t('smsPushTokenPlaceholder')),
              h('button', {
                type: 'button', className: 'br-sms-btn', disabled: Boolean(busy) || !pushReady,
                onClick: () => void test('pushplus'),
              }, t(busy === 'test-push' ? 'smsPushTesting' : 'smsPushTest'))),
            h('div', { className: 'br-sms-actions' },
              h('div', { className: 'br-sms-actions-right' },
                h('button', { type: 'button', className: 'br-sms-btn', disabled: Boolean(busy), onClick: closeIfIdle }, t('smsDone')),
                h('button', { type: 'submit', className: 'br-sms-btn br-sms-primary', disabled: Boolean(busy) },
                  t(busy === 'save' ? 'smsSaving' : 'smsSave'))))),
          h('div', { className: 'br-sms-status' },
            h('div', null, h('b', null, t('smsTitle')), ' · ', summaryLine),
            current?.configured ? h('div', null, smsDeliveryText(current, t, tag)) : null,
            current?.configured ? h('div', null, t('smsOneTimeNote')) : null))),
        document.body)
    }

    function PopoverContent({ snapshot, state, t, tag, open, anchor, anchorRef, dialogRef, closeBtnRef, closePanel, refresh, onDialogKeyDown, alerts, onOpenSms }) {
      const kind = snapshot?.kind || 'other'
      const errorCode = state.error || (snapshot && snapshot.status !== 'ok' ? (snapshot.errorCode || 'errUnknown') : null)
      const hasError = Boolean(errorCode)
      const ok = snapshot && snapshot.status === 'ok'
      const plan = prettyPlan(snapshot?.plan)
      const providerName = snapshot
        ? (snapshot.kind ? brandName(snapshot.kind, t) : (snapshot.provider || t('title')))
        : t('title')
      const model = snapshot?.selection?.model
      const statusText = t(headerStatusKey(state))
      const announceStatus = Boolean(state.error || !snapshot || snapshot.status !== 'ok')

      const children = []
      children.push(h('div', { className: 'br-pop-head', key: 'head' },
        h('div', { className: 'br-pop-kicker' },
          h('span', { className: 'br-mark' }, RadarIcon()),
          h('div', null,
            h('div', { className: 'br-pop-title', id: 'br-pop-title' }, t('title')),
            h('div', { className: 'br-pop-sub', 'aria-live': announceStatus ? 'polite' : undefined }, statusText))),
        h('button', {
          type: 'button', ref: closeBtnRef, className: 'br-iconbtn', 'aria-label': t('close'), title: t('close'), onClick: closePanel,
        }, CloseIcon())))

      if (!snapshot && state.loading) {
        children.push(h('div', { key: 'loading', className: 'br-loading-box' }, h(Spinner), t('loading')))
        children.push(h('div', { key: 'loading-hint', className: 'br-loading-hint' }, t('firstLoadHint')))
      } else if (!snapshot && hasError) {
        children.push(h(ErrorBlock, { key: 'error', code: errorCode, kind: null, t }))
      } else if (snapshot) {
        children.push(h('div', { key: 'hero', className: 'br-hero' },
          h('div', { className: 'br-hero-main' },
            h('div', { className: 'br-hero-line' },
              h('span', { className: 'br-hero-name' }, providerName),
              plan ? h('span', { className: 'br-chip' }, plan) : null),
            model ? h('div', { className: 'br-hero-model' }, t('model') + ' · ', h('b', null, model)) : null)))

        if (!ok) {
          children.push(h(ErrorBlock, { key: 'error', code: snapshot.errorCode || 'errUnknown', kind: snapshot.kind, t }))
        } else {
          if (hasError) {
            const message = t(errorKey(state.error))
            children.push(h('div', { key: 'refresh-warning', className: 'br-warning' },
              AlertIcon(), h('span', null, t('refreshFailed', { message }))))
          }
          if (snapshot.accountAvailable === false) {
            children.push(h('div', { key: 'account-warning', className: 'br-warning br-warning--neutral' },
              AlertIcon(), h('span', null, t('accountUnavailable'))))
          }

          const balances = Array.isArray(snapshot.balances) ? snapshot.balances : []
          const realBalance = hasRealBalance(snapshot)
          const windows = sortedWindows(Array.isArray(snapshot.windows) ? snapshot.windows : [])
          const quotaFirst = windows.length > 0 && !realBalance
          const balanceSection = h('section', { key: 'balance', className: 'br-section' },
            h('div', { className: 'br-section-head' },
              h('span', { className: 'br-section-title' }, t('balance'))),
            balances.length
              ? h('div', { className: 'br-balances' },
                balances.map((balance, index) => h('div', { className: 'br-balance-item', key: balance.currency + '-' + index },
                  h('span', { className: 'br-money' }, formatMoney(balance.amount, balance.currency, tag)),
                  h('span', { className: 'br-currency' }, balance.currency))))
              : h('div', null,
                h('div', { className: 'br-empty-strong' + (realBalance ? '' : ' br-muted') }, balanceText(snapshot, t, tag)),
                realBalance ? null : h('div', { className: 'br-muted' }, t('balanceUnavailable'))),
            bonusText(snapshot, t, tag)
              ? h('div', { className: 'br-bonus-line' }, bonusText(snapshot, t, tag))
              : null)

          const quotaSection = windows.length || ['chatgpt', 'claude', 'opencode-go'].includes(snapshot.kind)
            ? h('section', { key: 'quota', className: 'br-section' + (quotaFirst ? ' br-section--primary' : '') },
              h('div', { className: 'br-section-head' },
                h('span', { className: 'br-section-title' }, t('quota'))),
              windows.length
                ? windows.map((window, index) => h(DetailWindow, { key: String(window.id || index), window, t, tag }))
                : h('div', { className: 'br-muted' }, t('noWindows')))
            : null
          if (quotaFirst) {
            children.push(quotaSection)
            const quotaNote = snapshot.kind === 'chatgpt' && snapshot.credits?.hasCredits === false
              ? t('noCredits')
              : t('balanceUnavailable')
            children.push(h('div', { key: 'balance-note', className: 'br-quota-note' }, quotaNote))
          } else {
            children.push(balanceSection)
            if (quotaSection) children.push(quotaSection)
          }
          if (snapshot.kind === 'deepseek') {
            children.push(h(TodayUsage, { key: 'today-usage', usage: snapshot.todayUsage, t, tag }))
            children.push(h(SmsAlertSection, {
              key: 'sms-alerts', alerts, t, tag, onOpen: onOpenSms,
            }))
          }
          if (snapshot.spend) children.push(h(ExtraUsage, { key: 'extra', spend: snapshot.spend, t, tag }))
        }
      }

      children.push(h('div', { key: 'foot', className: 'br-pop-foot' },
        h('span', { className: 'br-updated' }, formatUpdatedAt(snapshot?.fetchedAt, t, tag)),
        h('button', {
          type: 'button', className: 'br-refresh', onClick: refresh, disabled: state.refreshing,
          'aria-label': state.refreshing ? t('refreshing') : t('refresh'), title: state.refreshing ? t('refreshing') : t('refresh'),
        },
        h('span', { className: state.refreshing ? 'br-spin' : '' }, RefreshIcon()),
        state.refreshing ? t('refreshing') : t('refresh'))))
      children.push(h('p', { key: 'note', className: 'br-pop-note' }, t('footerNote')))

      return ReactDOM.createPortal(
        h(React.Fragment, null,
          h('div', { className: 'br-backdrop', onMouseDown: (event) => { if (event.button === 0) closePanel() } }),
          h('section', {
            ref: dialogRef,
            className: 'br-pop ' + accentClass(snapshot?.kind),
            style: { left: anchor.left + 'px', bottom: anchor.bottom + 'px', width: anchor.width + 'px', maxHeight: anchor.maxHeight + 'px' },
            role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'br-pop-title', tabIndex: -1,
            onKeyDown: onDialogKeyDown,
          }, children)),
        document.body)
    }

    function BalanceActionFactory(ctx) {
      function BalanceAction(props) {
        const t = typeof props.t === 'function' ? props.t : (key, params) => String(params ? key : key)
        const tag = localeTag(ctx)
        const wide = props.wide !== false
        const sessionId = useActiveSessionId(ctx)
        const { state, refresh, setAlerts } = useBalanceSnapshot(ctx, sessionId)
        const [open, setOpen] = useState(false)
        const [smsOpen, setSmsOpen] = useState(false)
        const smsPromptedRef = useRef(false)
        const [anchor, setAnchor] = useState(null)
        const buttonRef = useRef(null)
        const dialogRef = useRef(null)
        const closeBtnRef = useRef(null)
        const openerRef = useRef(null)

        const closePanel = useCallback(() => {
          setOpen(false)
          const opener = openerRef.current && openerRef.current.isConnected ? openerRef.current : buttonRef.current
          window.setTimeout(() => {
            try { opener && opener.focus({ preventScroll: true }) } catch { /* focus is best effort */ }
          }, 0)
        }, [])

        const openPanel = useCallback(() => {
          openerRef.current = document.activeElement
          setOpen(true)
        }, [])

        const closeSms = useCallback(() => {
          setSmsOpen(false)
          window.setTimeout(() => {
            try { buttonRef.current && buttonRef.current.focus({ preventScroll: true }) } catch { /* best effort */ }
          }, 0)
        }, [])

        const openSms = useCallback(() => {
          setOpen(false)
          setSmsOpen(true)
        }, [])

        const toggle = useCallback(() => {
          if (open) closePanel()
          else openPanel()
        }, [open, closePanel, openPanel])

        const alerts = state.snapshot?.alerts || null

        useEffect(() => {
          if (!alerts || smsPromptedRef.current) return
          smsPromptedRef.current = true
          if (alerts.configured === false) {
            setOpen(false)
            setSmsOpen(true)
          }
        }, [alerts])

        useEffect(() => {
          if (!open) return undefined
          const focusTimer = window.setTimeout(() => {
            try { closeBtnRef.current && closeBtnRef.current.focus({ preventScroll: true }) } catch { /* best effort */ }
          }, 0)
          const onKeyDown = (event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              closePanel()
            }
          }
          document.addEventListener('keydown', onKeyDown, true)
          return () => {
            window.clearTimeout(focusTimer)
            document.removeEventListener('keydown', onKeyDown, true)
          }
        }, [open, closePanel])

        useLayoutEffect(() => {
          if (!open) return undefined
          const update = () => {
            const target = buttonRef.current
            if (!target) return
            const rect = target.getBoundingClientRect()
            const viewportWidth = Math.max(280, window.innerWidth)
            const width = Math.min(356, viewportWidth - 24)
            const left = Math.max(12, Math.min(rect.left, viewportWidth - width - 12))
            const bottom = Math.max(12, window.innerHeight - rect.top + 8)
            const maxHeight = Math.max(180, window.innerHeight - bottom - 12)
            setAnchor({ left, bottom, width, maxHeight })
          }
          update()
          window.addEventListener('resize', update)
          window.addEventListener('scroll', update, true)
          return () => {
            window.removeEventListener('resize', update)
            window.removeEventListener('scroll', update, true)
          }
        }, [open, wide, state.snapshot, state.loading, state.error])

        const onDialogKeyDown = (event) => {
          if (event.key !== 'Tab') return
          const dialog = dialogRef.current
          if (!dialog) return
          const focusable = Array.from(dialog.querySelectorAll('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'))
            .filter((element) => element.offsetParent !== null)
          if (!focusable.length) {
            event.preventDefault()
            dialog.focus()
            return
          }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey) {
            if (document.activeElement === first || !dialog.contains(document.activeElement)) {
              event.preventDefault()
              last.focus()
            }
          } else if (document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }

        let card = null
        const snap = state.snapshot
        if (wide) {
          if (snap && snap.status === 'ok') {
            card = h(CardOk, { snapshot: snap, stateError: state.error, t, tag, wide, buttonRef, open, toggle })
          } else if (snap) {
            card = h(CardBlank, { snapshot: snap, t, tag: tag, buttonRef, open, toggle })
          } else {
            card = h(CardMessage, { loading: state.loading && !state.error, error: state.error, t, buttonRef, open, toggle })
          }
        } else {
          const aria = summaryAria(snap, state, t, tag)
          card = h('div', { className: 'br-dock br-dock--collapsed' },
            h('button', {
              ref: buttonRef, type: 'button',
              className: 'br-railBtn ' + accentClass(snap?.kind) + (state.error ? ' br-railBtn--stale' : ''),
              'aria-label': aria, 'aria-haspopup': 'dialog', 'aria-expanded': open, title: aria, onClick: toggle,
            }, snap && snap.status === 'ok' ? RadarIcon() : AlertIcon()))
        }

        return h(React.Fragment, null,
          h('div', { className: 'br-root ' + accentClass(snap?.kind), 'data-balance-radar': true }, card),
          open && anchor
            ? h(PopoverContent, {
              snapshot: snap, state, t, tag, open, anchor, anchorRef: buttonRef, dialogRef, closeBtnRef,
              closePanel, refresh, onDialogKeyDown, alerts, onOpenSms: openSms,
            })
            : null,
          smsOpen
            ? h(SmsSettingsDialog, {
              alerts, t, tag, onClose: closeSms, onChanged: setAlerts,
            })
            : null)
      }
      BalanceAction.displayName = 'BalanceRadarAction'
      return BalanceAction
    }

    function apply(ctx) {
      const slots = readService(ctx, 'slots')
      const locale = readService(ctx, 'locale')
      if (!slots) return

      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute('data-dsh-balance-radar', '')
        style.textContent = STYLE
        document.head.appendChild(style)
        return () => { style.remove() }
      }, 'balance-radar: styles')

      if (locale) {
        ctx.effect(() => locale.register(NS, { zh: ZH, en: EN }), 'balance-radar: dictionaries')
      }

      const BalanceAction = BalanceActionFactory(ctx)
      ctx.effect(() => slots.inject('sidebar.footer.action', () => slots.register({
        name: 'sidebar.footer.action',
        id: 'balance-radar',
        order: 10,
        label: '余额雷达',
        locale: NS,
      }, BalanceAction)), 'balance-radar: sidebar dock')
    }

    // Pure helpers are exposed under a private key only so Node tests can
    // exercise state selection without a browser. The host loader ignores it.
    exports.__test = {
      hasRealBalance,
      hasQuotaFirst,
      headerStatusKey,
      summaryAria,
      applySnapshotResult,
      isRetryableSnapshot,
      todayUsageText,
      todayUsageMeta,
      smsMissingText,
      smsSummaryText,
      smsDeliveryText,
      smsErrorText,
      nextSmtpEncryptionState,
    }
    exports.inject = ['slots', 'locale']
    exports.apply = apply
    return exports
  },
})
