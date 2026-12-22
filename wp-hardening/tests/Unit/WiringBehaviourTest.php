<?php

declare(strict_types=1);

namespace WpHardening\Tests\Unit;

use Brain\Monkey\Actions;
use Brain\Monkey\Filters;
use Brain\Monkey\Functions;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use WpHardening\Control;
use WpHardening\Controls\SecurityHeaders;
use WpHardening\Controls\ServerRules;
use WpHardening\Controls\UserEnumeration;
use WpHardening\Controls\XmlRpc;
use WpHardening\Env\Paths;
use WpHardening\Env\PhpHeaders;
use WpHardening\Integrations;
use WpHardening\Plugin;
use WpHardening\Settings;
use WpHardening\State;
use WpHardening\Tests\BufferOutput;
use WpHardening\Tests\CliStop;
use WpHardening\Tests\FakeConstants;
use WpHardening\Tests\FakeHeaders;
use WpHardening\Tests\TestCase;

/**
 * Holds the README's promises where the plugin meets WordPress: each hook is run the way WordPress runs
 * it (by priority, with only the arguments the callback asked for), the settings reach the option, and
 * `wp harden audit` runs the file walks. A guard that works when a test calls it directly does nothing
 * on a site if its hook is missing or registered with the wrong arguments.
 */
final class WiringBehaviourTest extends TestCase
{
    private string $root = '';

    protected function tearDown(): void
    {
        unset($_GET['author']);
        parent::tearDown();
    }

    private function root(): string
    {
        if ($this->root === '') {
            $this->root = $this->tempDir() . '/site';
            mkdir($this->root . '/wp-content/uploads', 0755, true);
        }
        return $this->root;
    }

    private function paths(): Paths
    {
        $root = $this->root();
        return new Paths($root, $root . '/wp-content', $root . '/wp-content/uploads', $root . '/wp-content/mu-plugins');
    }

    private function integrations(): Integrations
    {
        return new Integrations(new FakeConstants(), Settings::fromArray([]));
    }

    /**
     * The callbacks a control adds to one hook, with the priority and the number of arguments it asked for.
     *
     * @return list<array{0: callable, 1: int, 2: int}>
     */
    private function callbacks(Control $control, string $hook, bool $action = false): array
    {
        $added = [];
        ($action ? Actions\expectAdded($hook) : Filters\expectAdded($hook))
            ->zeroOrMoreTimes()
            ->whenHappen(static function (callable $callback, int $priority = 10, int $accepted = 1) use (&$added): void {
                $added[] = [$callback, $priority, $accepted];
            });
        $control->register();
        return $added;
    }

    /**
     * Runs a filter as WordPress does. An action is the same call with its result ignored.
     *
     * @param list<array{0: callable, 1: int, 2: int}> $callbacks
     */
    private static function runHook(array $callbacks, mixed $value, mixed ...$rest): mixed
    {
        usort($callbacks, static fn (array $a, array $b): int => $a[1] <=> $b[1]);
        foreach ($callbacks as [$callback, , $accepted]) {
            $value = $callback(...\array_slice([$value, ...$rest], 0, $accepted));
        }
        return $value;
    }

    public function testAnAnonymousRequestForTheUsersRouteIsRefusedThroughTheHook(): void
    {
        $hook = $this->callbacks(new UserEnumeration(), 'rest_pre_dispatch');

        $users = self::runHook($hook, null, new \stdClass(), new \WP_REST_Request('/wp/v2/users'));
        self::assertInstanceOf(\WP_Error::class, $users);
        self::assertSame(['status' => 401], $users->get_error_data());
        self::assertNull(self::runHook($hook, null, new \stdClass(), new \WP_REST_Request('/wp/v2/posts')));
    }

    public function testAnAuthorQueryIsNotRedirectedToTheLoginName(): void
    {
        $hook = $this->callbacks(new UserEnumeration(), 'redirect_canonical');
        $target = 'https://example.org/author/editor/';

        $_GET['author'] = '1';
        self::assertFalse(self::runHook($hook, $target, 'https://example.org/?author=1'));
        unset($_GET['author']);
        self::assertSame($target, self::runHook($hook, $target, 'https://example.org/Author/editor'));
    }

    public function testOnlyTheUsersSitemapIsRemoved(): void
    {
        $hook = $this->callbacks(new UserEnumeration(), 'wp_sitemaps_add_provider');
        $provider = new \stdClass();

        self::assertFalse(self::runHook($hook, $provider, 'users'));
        self::assertSame($provider, self::runHook($hook, $provider, 'posts'));
    }

    public function testXmlrpcMethodsAnotherPluginAddsLateAreRemovedToo(): void
    {
        $hook = $this->callbacks(new XmlRpc($this->integrations()), 'xmlrpc_methods');
        $hook[] = [static fn (array $methods): array => $methods + ['other.run' => 'x'], 999, 1];

        self::assertSame([], self::runHook($hook, ['system.multicall' => 'y']));
    }

    /** WordPress prints the RSD link from wp_head at priority 10. */
    public function testTheRsdLinkIsRemovedBeforeWordPressPrintsIt(): void
    {
        $head = [];
        Actions\expectRemoved('wp_head')->zeroOrMoreTimes()->whenHappen(static function (string $callback) use (&$head): void {
            $head[] = 'removed ' . $callback;
        });
        $hook = $this->callbacks(new XmlRpc($this->integrations()), 'wp_head', true);
        $hook = [[static function () use (&$head): void {
            $head[] = 'WordPress prints the link here';
        }, 10, 0], ...$hook];

        self::runHook($hook, null);

        self::assertSame(['removed rsd_link', 'WordPress prints the link here'], $head);
    }

    public function testAnEmbedViewGetsNoFrameHeaderThroughTheHook(): void
    {
        $headers = new FakeHeaders();
        $hook = $this->callbacks(new SecurityHeaders(Settings::fromArray([]), $headers, $this->integrations()), 'send_headers', true);

        self::runHook($hook, (object) ['query_vars' => []]);
        self::assertArrayHasKey('X-Frame-Options', $headers->out);

        $headers->out = [];
        self::runHook($hook, (object) ['query_vars' => ['embed' => 'true']]);
        self::assertArrayNotHasKey('X-Frame-Options', $headers->out);
        self::assertArrayHasKey('X-Content-Type-Options', $headers->out);
    }

    /** headers_list() returns "Name: value" lines; only the name may be compared. */
    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testAHeaderPhpAlreadySetIsNotSentAgain(): void
    {
        $sent = [];
        Functions\when('WpHardening\Env\headers_sent')->justReturn(false);
        Functions\when('WpHardening\Env\headers_list')->justReturn(['X-Frame-Options: DENY', 'Content-Type: text/html']);
        Functions\when('WpHardening\Env\header')->alias(static function (string $line) use (&$sent): void {
            $sent[] = strstr($line, ':', true);
        });

        (new SecurityHeaders(Settings::fromArray([]), new PhpHeaders(), $this->integrations()))->send();

        self::assertContains('X-Content-Type-Options', $sent);
        self::assertNotContains('X-Frame-Options', $sent);
    }

    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testJetpackIsDetectedByItsClassAlone(): void
    {
        eval('class Jetpack {}');
        $control = new XmlRpc($this->integrations());

        self::assertFalse($control->blocking());
        self::assertSame(['jetpack.x' => 'y'], $control->filterMethods(['jetpack.x' => 'y']));
    }

    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testUninstallDeletesThePluginsOption(): void
    {
        \define('WP_UNINSTALL_PLUGIN', 'wp-hardening/wp-hardening.php');
        Functions\expect('delete_option')->once()->with('wp_hardening');

        require \dirname(__DIR__, 2) . '/uninstall.php';
    }

    private function plugin(array $stored = []): Plugin
    {
        return new Plugin(Settings::fromArray($stored), new FakeConstants(), new FakeHeaders(), $this->paths());
    }

    public function testApplyStoresTheNewSettingsInTheOption(): void
    {
        $stored = [];
        Functions\when('get_option')->justReturn([]);
        Functions\when('update_option')->alias(static function (string $name, mixed $value) use (&$stored): bool {
            $stored[$name] = $value;
            return true;
        });

        $this->plugin()->command(new BufferOutput())->apply([], ['only' => 'version']);

        self::assertTrue($stored['wp_hardening']['enabled']['version'] ?? null);
        self::assertFalse($stored['wp_hardening']['enabled']['xmlrpc']);
    }

    public function testRevertWithDryRunSavesNothing(): void
    {
        Functions\when('get_option')->justReturn(['enabled' => ['version' => true]]);
        Functions\expect('update_option')->never();
        $out = new BufferOutput();

        $this->plugin()->command($out)->revert([], ['only' => 'version', 'dry-run' => true]);

        self::assertStringContainsString('version: would turn off.', $out->text());
        self::assertStringContainsString('Dry run: nothing was saved.', $out->text());
    }

    public function testAuditWithoutFastWalksTheFilesAndExitsWithOne(): void
    {
        Functions\when('get_option')->alias(static fn (string $n, mixed $d = false): mixed => $n === 'permalink_structure' ? '/%postname%/' : $d);
        Functions\when('get_users')->justReturn([]);
        Functions\when('get_plugins')->justReturn([]);
        Functions\when('is_multisite')->justReturn(false);
        Functions\when('wp_get_themes')->justReturn([]);
        Functions\when('is_child_theme')->justReturn(true);
        Functions\when('wp_load_alloptions')->justReturn([]);
        Functions\when('_get_cron_array')->justReturn([]);
        file_put_contents($this->root() . '/wp-content/uploads/planted.php', '<?php');
        $out = new BufferOutput();

        try {
            $this->plugin()->command($out)->audit([], ['format' => 'json']);
            self::fail('PHP in uploads should halt with 1');
        } catch (CliStop $stop) {
            self::assertSame(1, $stop->getCode());
        }
        $verdicts = array_column($out->json[0], 'verdict', 'id');
        self::assertSame('fail', $verdicts['INT-02'] ?? null);
        self::assertSame([], array_diff(['INT-01', 'INT-03', 'INT-14', 'INT-15', 'INT-20', 'INT-21'], array_keys($verdicts)), 'the other checks the README marks as CLI only');
    }

    private function rules(array $constants = []): ServerRules
    {
        return new ServerRules($this->paths(), new Integrations(new FakeConstants($constants), Settings::fromArray([])), ['SERVER_SOFTWARE' => 'Apache']);
    }

    public function testAHalfPastedRootBlockIsNamed(): void
    {
        $rules = $this->rules();
        file_put_contents($this->root() . '/.htaccess', ServerRules::BEGIN . "\nOptions -Indexes\n");
        file_put_contents($this->root() . '/wp-content/uploads/.htaccess', $rules->uploadsBlock());

        $report = $rules->report(true);

        self::assertSame(State::Recommended, $report->state);
        self::assertStringContainsString('the site root .htaccess', $report->summary);
        self::assertStringContainsString('BEGIN line but no END line', $report->summary);
    }

    public function testEveryHeaderThePluginSendsIsFoundWhateverTheDirective(): void
    {
        file_put_contents($this->root() . '/.htaccess', implode("\n", [
            'Header add Strict-Transport-Security "max-age=1"',
            'Header append X-Content-Type-Options nosniff',
            'Header always append Referrer-Policy no-referrer',
            'Header always add X-Frame-Options DENY',
            'Header set Content-Security-Policy-Report-Only "default-src *"',
        ]) . "\n");

        self::assertSame(
            ['Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy', 'X-Frame-Options', 'Content-Security-Policy-Report-Only'],
            $this->rules()->serverHeaders(),
        );
    }

    public function testAFilesSectionWithATildeAlsoCountsAsADeny(): void
    {
        file_put_contents($this->root() . '/.htaccess', "<Files ~ \"^xmlrpc\\.php$\">\n  Require all denied\n</Files>\n");

        self::assertTrue($this->rules()->deniesXmlrpc());
        self::assertSame(State::Critical, $this->rules(['JETPACK__VERSION' => '14.0'])->report(false)->state);
    }
}
