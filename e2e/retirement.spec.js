import { test, expect } from '@playwright/test';

test('reveals the first qualifying age and verifies the spending boundary at that age', async ({ page }) => {
    await page.goto('/e2e/?dark');
    const status = page.getByRole('status');
    const search = page.getByRole('button', { name: 'חיפוש גיל' });
    await page.getByLabel(/יתרת יעד בסיום/).fill('50000');
    await expect(page.getByText('גיל 61', { exact: true })).toHaveCount(0);
    await search.click();
    await expect(status.locator('strong')).toHaveText('61');
    const match = page.getByRole('button', { name: /^61 · 10,000/ });
    await expect(match).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('גיל 60', { exact: true })).toBeVisible();
    const limit = status.locator('bdi').filter({ hasText: '₪' });
    await expect(limit).toHaveText(/[\d,]+ ₪/);
    const amount = Number((await limit.innerText()).replace(/\D/g, ''));
    expect(amount).toBeGreaterThan(10000);
    const spending = page.getByLabel(/הוצאה חודשית ₪/);
    for (const [value, age] of [[amount, '61'], [amount + 1, '62']]) {
        await spending.fill(String(value));
        await search.click();
        await expect(status.locator('strong')).toHaveText(age);
    }
});

test('changing the target cancels a monthly search and discards late results', async ({ page }) => {
    await page.goto('/e2e/');
    await page.getByLabel('סוג חיפוש').selectOption('monthly');
    const search = page.getByRole('button', { name: 'חיפוש גיל' });
    await search.click();
    await expect(page.getByRole('button', { name: 'עצירה' })).toBeVisible();
    await page.getByLabel(/הוצאה חודשית ₪/).fill('1000');
    await search.click();
    const status = page.getByRole('status');
    await expect(status.locator('strong')).toHaveText('53 שנים');
    await expect(status).toContainText('₪');
    await page.getByLabel(/יתרת יעד בסיום/).fill('900000');
    await expect(status).not.toContainText('₪');
    await expect(page.getByRole('button', { name: '53 שנים · 1,000 ₪ · 0%', exact: true })).toBeEnabled();
});

test('report uses the window height, supports zoom and closes from inside the frame', async ({ page }) => {
    await page.goto('/e2e/?report&dark');
    const frame = page.frameLocator('iframe');
    const article = frame.locator('article').first();
    await expect(article).toBeVisible();
    expect((await page.locator('iframe').boundingBox()).height).toBeGreaterThan(500);
    const width = (await article.boundingBox()).width;
    await page.getByRole('button', { name: 'הגדלה' }).click();
    await expect.poll(async () => (await article.boundingBox()).width).toBeGreaterThan(width);
    await page.getByRole('button', { name: '120%' }).click();
    await expect.poll(async () => (await article.boundingBox()).width).toBeCloseTo(width);
    await article.click();
    await page.keyboard.press('Escape');
    await expect(page.locator('iframe')).toHaveCount(0);
});

test('strategy explanations respond to hover and keyboard after the simulation', async ({ page }) => {
    await page.goto('/e2e/?strategies');
    const explanation = page.locator('[aria-live="polite"]');
    await page.getByRole('button', { name: 'fourPercent' }).hover();
    await expect(explanation).toContainText('4%');
    await page.getByRole('button', { name: 'interestOnly' }).focus();
    await expect(explanation).toContainText('בחודש של הפסד');
});
