/**
 * 冒烟脚本共用：进入家长后台
 *
 * 新版交互为应用内 PIN 面板（.pin-input），验证一次后本会话免输；
 * 旧版线上仍是原生 prompt（由各脚本的 dialog 处理器应答），故 fill 失败时静默继续。
 */
export async function enterParent(page, pin = '1234') {
  await page.getByText('家长', { exact: true }).click()
  const input = page.locator('.pin-input')
  try {
    await input.waitFor({ state: 'visible', timeout: 2000 })
    await input.fill(pin)
    await page.getByRole('button', { name: '进入' }).click()
  } catch { /* 已记住本会话，直接进入 */ }
  await page.getByText('家长后台').waitFor({ timeout: 15000 })
}

/**
 * 冒烟脚本共用：以孩子身份进入
 * 设了 PIN 的孩子会弹应用内 PIN 面板（.pin-input），填 PIN 进入；
 * 未设 PIN 或本会话已验证过则直接进入。
 */
export async function enterKid(page, name, pin = '1111') {
  await page.locator('.role-card', { hasText: name }).first().click()
  const input = page.locator('.pin-input')
  try {
    await input.waitFor({ state: 'visible', timeout: 2000 })
    await input.fill(pin)
    await page.getByRole('button', { name: '进入' }).click()
  } catch { /* 无 PIN 或本会话已记住，直接进入 */ }
}
