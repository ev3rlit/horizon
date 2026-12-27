// The test uses a fresh temporary profile and changes only its unsaved layout.
// A real canvas now passes through the ordinary editor's quit confirmation.
export async function closeTrainingWindow(app, page) {
  if (!app) return
  if (!page || page.isClosed()) return app.close()
  const confirm = page
    .getByRole('dialog', { name: '변경 내용 확인' })
    .getByRole('button', { name: '변경 버리기' })
  const answer = confirm.click({ timeout: 15000 }).catch(async (error) => {
    if (page.isClosed()) return
    // Do not strand the test process after a renderer failure.
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().forEach((win) => win.destroy()),
    )
    throw error
  })
  await Promise.all([answer, app.close()])
}
