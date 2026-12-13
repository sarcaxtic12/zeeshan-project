import { expect, test } from '@playwright/test';
import { installMockApi } from '../fixtures/mockApi';

const FORBIDDEN_RAW_LLM_RE =
  /\b(modelUsed|stageReached|localScore|synthesisModel)\b|gemini-[0-9]/i;

test.describe('Journey 03 — Epistemic Trust, Source Chips & Rumor Verification (AC-18, AC-19)', () => {
  test('StoryCard renders 4-tier badge + score, source chips above headline -> verbatim preview, Level-2 Nutrition Label, and zero raw LLM metadata', async ({
    page,
  }) => {
    await installMockApi(page);

    await page.goto('/', { waitUntil: 'networkidle' });
    const firstCard = page.getByTestId('story-card').first();
    await expect(firstCard).toBeVisible();

    // 4-tier epistemic badge + rounded 1-10 score + immediate AI disclosure
    await expect(firstCard).toContainText('Confirmed');
    await expect(firstCard).toContainText('9/10');
    await expect(firstCard.getByTestId('ai-disclosure-badge')).toHaveText('AI Summary');

    // Primary source chips MUST precede the headline in DOM order
    const secChip = firstCard.getByRole('button', { name: /^SEC 8-K/i });
    const headlineBtn = firstCard.getByRole('button', {
      name: /^NVIDIA Files SEC 8-K/i,
    });
    await expect(secChip).toBeVisible();
    await expect(headlineBtn).toBeVisible();

    const chipPrecedesHeadline = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="story-card"]');
      if (!card) return false;
      const buttons = Array.from(card.querySelectorAll('button'));
      const chip = buttons.find((b) => /SEC 8-K/i.test(b.textContent ?? ''));
      const headline = buttons.find((b) => /NVIDIA Files SEC 8-K/i.test(b.textContent ?? ''));
      if (!chip || !headline) return false;
      return Boolean(
        chip.compareDocumentPosition(headline) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
    });
    expect(chipPrecedesHeadline).toBe(true);

    // Click SEC 8-K source chip -> in-place verbatim quote preview + "Open original ↗"
    await secChip.click();
    const quotePreview = firstCard.getByTestId('source-quote-preview');
    await expect(quotePreview).toBeVisible();
    await expect(quotePreview).toContainText(/Item 8\.01 Other Events/i);

    const openOriginalLink = quotePreview.getByRole('link', {
      name: /Open original/i,
    });
    await expect(openOriginalLink).toHaveAttribute('target', '_blank');
    const rel = await openOriginalLink.getAttribute('rel');
    expect(rel ?? '').toContain('noopener');
    expect(rel ?? '').toContain('noreferrer');

    // Open Level-2 Nutrition Label drawer
    await headlineBtn.click();
    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText(/Verification Nutrition Label/i)).toBeVisible();
    await expect(drawer.getByText(/Confirmed Facts/i)).toBeVisible();
    await expect(drawer.getByText(/Unverified \/ Speculative Claims/i)).toBeVisible();
    await expect(
      drawer.getByText(/Overstated certainty relative to source evidence/i),
    ).toBeVisible();

    // Zero raw LLM telemetry rendered on Level-1 card or Level-2 drawer
    const combinedText = `${await firstCard.innerText()}\n${await drawer.innerText()}`;
    expect(combinedText).not.toMatch(FORBIDDEN_RAW_LLM_RE);
  });

  test('Verify tab consumes Android PWA share_target query params and renders URL inspection audit + impact links', async ({
    page,
  }) => {
    await installMockApi(page);

    const sharedUrl =
      'https://www.reuters.com/technology/nvidia-packaging-capacity-2026-12-12/';
    await page.goto(
      `/verify?title=${encodeURIComponent('NVIDIA Packaging Update')}&url=${encodeURIComponent(sharedUrl)}`,
      { waitUntil: 'networkidle' },
    );

    const inputBox = page.getByTestId('verify-input');
    await expect(inputBox).toHaveValue(sharedUrl);

    const resultCard = page.getByTestId('verify-result');
    await expect(resultCard).toBeVisible();
    await expect(page.getByTestId('verify-mode-badge')).toHaveText('URL Inspected');
    await expect(resultCard).toContainText('Confirmed');
    await expect(resultCard).toContainText('9/10');
    await expect(page.getByTestId('verify-audit-breakdown')).toBeVisible();
    await expect(page.getByTestId('verify-impact-link-NVDA')).toBeVisible();

    const resultText = await resultCard.innerText();
    expect(resultText).not.toMatch(FORBIDDEN_RAW_LLM_RE);
  });

  test('Verify tab classifies an uncorroborated rumor honestly at 1/10 with zero fabricated sources', async ({
    page,
  }) => {
    await installMockApi(page);

    await page.goto('/verify', { waitUntil: 'networkidle' });
    await page
      .getByTestId('verify-input')
      .fill('Secret unannounced merger rumored on anonymous forum');
    await page.getByTestId('verify-submit-btn').click();

    const resultCard = page.getByTestId('verify-result');
    await expect(resultCard).toBeVisible();
    await expect(page.getByTestId('verify-mode-badge')).toHaveText(
      'Uncorroborated Claim',
    );
    await expect(resultCard).toContainText('1/10');
    await expect(page.getByTestId('verify-uncorroborated-notice')).toContainText(
      /No corroborating sources found in the last 48 hours/i,
    );
  });
});
