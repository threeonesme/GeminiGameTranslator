"""Interact with the offline workbench through its visible navigation."""
from time import monotonic
from playwright.sync_api import expect


def wait_until(page, expression, arg=None, timeout=30):
    """Poll with Playwright's evaluate, without requiring eval in the page CSP."""
    deadline = monotonic() + timeout
    while not page.evaluate(expression, arg):
        if monotonic() >= deadline:
            raise AssertionError('Timed out waiting for ' + expression)
        page.wait_for_timeout(30)


def reveal(page, selector, step=None, panel=None):
    """Open a step and optional details without forcing a hidden click."""
    target = page.locator(selector)
    if target.is_visible():
        return target
    if step:
        button = page.locator(f'#step{step}')
        if button.get_attribute('aria-current') != 'step':
            button.click()
    if panel and not page.locator(f'#{panel}').evaluate('el => el.open'):
        page.locator(f'#{panel} > summary').click()
    expect(target).to_be_visible()
    return target


def set_lines(page, value):
    reveal(page, '#lines', 'Source', 'splitOptions').fill(str(value))
    # Changing this setting starts a debounced worker and invalidates the old job.
    wait_until(page, 'n => job?.maxLines === n && !activeSplit', arg=value)
    expect(page.locator('#splitStatus')).to_contain_text('切分完成')


def run_action(page, selector, step=None, panel=None):
    """Wait for actions backed by createRun, scanOutputs, or reviewWork."""
    reveal(page, selector, step, panel).click()
    wait_until(page, '!reading && !writing && !reviewBusy')


def load_translations(page, files):
    button = reveal(page, '#load', 'Check', 'manualOptions')
    with page.expect_file_chooser() as chooser:
        button.click()
    chooser.value.set_files(files)
    wait_until(page, '!reading && !reviewBusy')


def open_project(page, selector='#openRecent'):
    button = page.locator(selector)
    if selector == '#openProject' and not button.is_visible():
        page.click('#switchProject')
    expect(button).to_be_visible()
    button.click()
    # openSaved releases the button only after restoring drafts and decisions.
    expect(button).to_be_enabled()
