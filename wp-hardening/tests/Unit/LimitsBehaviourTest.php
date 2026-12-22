<?php

declare(strict_types=1);

namespace WpHardening\Tests\Unit;

use Brain\Monkey\Functions;
use WpHardening\Audit\Audit;
use WpHardening\Audit\Verdict;
use WpHardening\Controls\LoginLimiter;
use WpHardening\Env\Paths;
use WpHardening\Settings;
use WpHardening\Tests\FakeConstants;
use WpHardening\Tests\TestCase;

/**
 * Holds the limits the plugin states (README and settings messages) at the limit and one step past it:
 * login lockout times, setting ranges, audit thresholds, the 20,000-file walk and the database markers.
 */
final class LimitsBehaviourTest extends TestCase
{
    private int $now = 1_800_000_000;

    private string $root = '';

    protected function tearDown(): void
    {
        unset($GLOBALS['wpdb'], $_SERVER['REMOTE_ADDR']);
        parent::tearDown();
    }

    /** Transients that expire on the fake clock, as the real ones expire on the server's. */
    private function expiringTransients(): void
    {
        $store = new \ArrayObject();
        Functions\when('set_transient')->alias(function (string $k, mixed $v, int $ttl) use ($store): bool {
            $store[$k] = [$v, $this->now + $ttl];
            return true;
        });
        Functions\when('get_transient')->alias(fn (string $k): mixed => isset($store[$k]) && $store[$k][1] > $this->now ? $store[$k][0] : false);
        Functions\when('delete_transient')->alias(static function (string $k) use ($store): bool {
            unset($store[$k]);
            return true;
        });
    }

    /** @param array<string, mixed> $settings */
    private function limiter(array $settings): LoginLimiter
    {
        return new LoginLimiter(Settings::fromArray($settings + ['login_max_attempts' => 3]), fn (): int => $this->now);
    }

    public function testTheCountingWindowAndTheLockoutEachFollowTheirOwnSetting(): void
    {
        $this->expiringTransients();
        $_SERVER['REMOTE_ADDR'] = '203.0.113.7';
        $limiter = $this->limiter(['login_window_minutes' => 60, 'login_lockout_minutes' => 5]);
        foreach ([0, 30 * 60, 29 * 60] as $wait) {
            $this->now += $wait;
            $limiter->recordFailure('editor');
        }
        self::assertInstanceOf(\WP_Error::class, $limiter->gate(null), 'three failures inside 60 minutes');
        $lockedAt = $this->now;
        $this->now = $lockedAt + 299;
        self::assertInstanceOf(\WP_Error::class, $limiter->gate(null), 'still locked one second before 5 minutes');
        $this->now = $lockedAt + 300;
        self::assertNull($limiter->gate(null), 'free after 5 minutes');
    }

    public function testALockoutLongerThanTheWindowLastsItsWholeLength(): void
    {
        $this->expiringTransients();
        $_SERVER['REMOTE_ADDR'] = '203.0.113.7';
        $limiter = $this->limiter(['login_window_minutes' => 1, 'login_lockout_minutes' => 120]);
        for ($i = 0; $i < 3; $i++) {
            $limiter->recordFailure('editor');
        }
        $this->now += 119 * 60;
        self::assertInstanceOf(\WP_Error::class, $limiter->gate(null));
    }

    public function testAnAddressAddedToTheAllowlistDuringALockoutGetsInAtOnce(): void
    {
        $this->expiringTransients();
        $_SERVER['REMOTE_ADDR'] = '203.0.113.7';
        $limiter = $this->limiter([]);
        for ($i = 0; $i < 3; $i++) {
            $limiter->recordFailure('editor');
        }
        self::assertInstanceOf(\WP_Error::class, $limiter->gate(null));
        self::assertNull($this->limiter(['login_allowlist' => ['203.0.113.7']])->gate(null));
    }

    public function testEachNumberSettingKeepsItsLimitAndRefusesOnePastIt(): void
    {
        $limits = [
            'login_max_attempts' => [3, 50],
            'login_window_minutes' => [1, 1440],
            'login_lockout_minutes' => [1, 1440],
            'hsts_max_age' => [0, 63072000],
        ];
        foreach ($limits as $key => [$min, $max]) {
            foreach ([$min, $max] as $ok) {
                self::assertSame($ok, Settings::sanitize([$key => (string) $ok])['values'][$key], "{$key}={$ok}");
            }
            foreach ([$min - 1, $max + 1] as $bad) {
                $result = Settings::sanitize([$key => (string) $bad]);
                self::assertSame(Settings::DEFAULTS[$key], $result['values'][$key], "{$key}={$bad}");
                self::assertCount(1, $result['errors'], "{$key}={$bad}");
            }
        }
    }

    public function testPreloadIsRefusedOneSecondShortOfAYear(): void
    {
        $result = Settings::sanitize(['hsts_preload' => '1', 'hsts_subdomains' => '1', 'hsts_max_age' => '31535999']);
        self::assertFalse($result['values']['hsts_preload']);
        self::assertCount(1, $result['errors']);
    }

    public function testAnyControlCharacterInAHeaderValueIsRefused(): void
    {
        foreach (["\x00", "\t", "\x0B", "\x1B", "\x7F"] as $char) {
            $result = Settings::sanitize(['csp_report_only' => "default-src 'self';{$char}img-src *"]);
            self::assertSame(Settings::DEFAULT_CSP, $result['values']['csp_report_only'], bin2hex($char));
            self::assertCount(1, $result['errors'], bin2hex($char));
        }
        // A comma would start a second policy in the same header.
        self::assertSame('', Settings::sanitize(['csp_report_uri' => 'https://report.example/a,b'])['values']['csp_report_uri']);
    }

    /** @param array<string, mixed> $constants */
    private function audit(array $constants = []): Audit
    {
        if ($this->root === '') {
            $this->root = $this->tempDir() . '/site';
            mkdir($this->root . '/wp-content/uploads', 0755, true);
        }
        $paths = new Paths($this->root, $this->root . '/wp-content', $this->root . '/wp-content/uploads', $this->root . '/wp-content/mu-plugins');
        return new Audit($paths, new FakeConstants($constants), '8.3.6', '256M', fn (): int => $this->now);
    }

    public function testOpenRegistrationFailsForEveryRoleThatCanPublish(): void
    {
        Functions\when('is_multisite')->justReturn(false);
        foreach (['administrator' => Verdict::Fail, 'editor' => Verdict::Fail, 'author' => Verdict::Fail, 'shop_manager' => Verdict::Fail, 'contributor' => Verdict::Warn] as $role => $verdict) {
            Functions\when('get_option')->alias(static fn (string $n): mixed => ['users_can_register' => '1', 'default_role' => $role][$n] ?? false);
            self::assertSame($verdict, $this->audit()->registration()->verdict, $role);
        }
    }

    public function testAKeyOf31CharactersIsShortAndOf32IsNot(): void
    {
        $names = ['AUTH_KEY', 'SECURE_AUTH_KEY', 'LOGGED_IN_KEY', 'NONCE_KEY', 'AUTH_SALT', 'SECURE_AUTH_SALT', 'LOGGED_IN_SALT', 'NONCE_SALT'];
        $salts = [];
        foreach ($names as $i => $name) {
            $salts[$name] = str_repeat(\chr(65 + $i), 32);
        }
        self::assertSame(Verdict::Pass, $this->audit($salts)->salts()->verdict);
        $salts['NONCE_KEY'] = substr($salts['NONCE_KEY'], 1);
        self::assertSame(['NONCE_KEY'], $this->audit($salts)->salts()->evidence);
    }

    public function testThreeThemesPassAndFourDoNot(): void
    {
        Functions\when('get_plugins')->justReturn([]);
        Functions\when('is_multisite')->justReturn(false);
        Functions\when('get_option')->justReturn([]);
        Functions\when('wp_get_themes')->justReturn(['a' => 1, 'b' => 2, 'c' => 3]);
        self::assertSame(Verdict::Pass, $this->audit()->unusedCode()->verdict);
        Functions\when('wp_get_themes')->justReturn(['a' => 1, 'b' => 2, 'c' => 3, 'd' => 4]);
        self::assertSame(Verdict::Warn, $this->audit()->unusedCode()->verdict);
    }

    public function testAutoloadedOptionsWarnOneByteOver800Kilobytes(): void
    {
        Functions\when('wp_load_alloptions')->justReturn(['a' => str_repeat('x', 819200)]);
        self::assertSame(Verdict::Pass, $this->audit()->autoloadSize()->verdict);
        Functions\when('wp_load_alloptions')->justReturn(['a' => str_repeat('x', 819200), 'b' => 'x']);
        self::assertSame(Verdict::Warn, $this->audit()->autoloadSize()->verdict);
    }

    public function testRecentMeansThe30DaysBeforeNow(): void
    {
        $audit = $this->audit();
        // A minute either side: the stream wrapper Brain Monkey loads reports mtimes one second late.
        foreach (['in.php' => 30 * 86400 - 60, 'out.php' => 30 * 86400 + 60] as $name => $age) {
            $file = $this->root . '/wp-content/' . $name;
            file_put_contents($file, '<?php');
            touch($file, $this->now - $age);
        }
        self::assertSame(['in.php'], $audit->recentPhp()->evidence);
    }

    public function testAWalkThatStoppedAt20000FilesIsAWarningNeverAPass(): void
    {
        $audit = $this->audit();
        $uploads = $this->root . '/wp-content/uploads';
        for ($i = 0; $i < 20000; $i++) {
            touch("{$uploads}/{$i}.txt");
        }
        self::assertSame(Verdict::Pass, $audit->uploadsPhp()->verdict, 'exactly 20,000 files are all read');
        self::assertSame(Verdict::Info, $audit->recentPhp()->verdict);

        touch("{$uploads}/one-more.txt");
        $finding = $audit->uploadsPhp();
        self::assertSame(Verdict::Warn, $finding->verdict);
        self::assertSame(['files=20000'], $finding->evidence);
        self::assertSame(Verdict::Warn, $audit->recentPhp()->verdict);
    }

    public function testPhpHiddenInAnyKindOfImageIsFound(): void
    {
        $audit = $this->audit();
        $names = ['a.ico', 'b.png', 'c.jpg', 'd.jpeg', 'e.gif', 'f.webp', 'g.bmp', 'h.svg'];
        foreach ($names as $name) {
            // After 100,000 bytes of picture, where an appended payload sits.
            file_put_contents($this->root . '/wp-content/uploads/' . $name, str_repeat("\x01", 100_000) . '<?php system($_GET[0]);');
        }
        $finding = $audit->uploadsPhp();
        self::assertSame(Verdict::Fail, $finding->verdict);
        self::assertEqualsCanonicalizing(array_map(static fn (string $n): string => "{$n} (image with PHP inside)", $names), $finding->evidence);
    }

    public function testAGroupWritableWpConfigIsNotCalledWritableByEveryAccount(): void
    {
        $audit = $this->audit();
        file_put_contents($this->root . '/wp-config.php', '<?php');
        chmod($this->root . '/wp-config.php', 0660);
        self::assertSame(Verdict::Pass, $audit->wpConfigMode()->verdict);
    }

    /** A database that applies the OR of LIKE '%needle%' conditions to its rows. */
    private function database(): object
    {
        return new class () {
            public string $options = 'wp_options';
            public string $posts = 'wp_posts';
            /** @var array<string, string> */
            public array $optionRows = ['o_php' => 'a <?php b', 'o_echo' => 'a <?= $b', 'o_b64' => 'base64_decode("x")', 'o_eval' => 'eval($x)', 'o_plain' => 'hello'];
            /** @var array<int, string> */
            public array $postRows = [1 => '<script src=x>', 2 => '<iframe src=x>', 3 => '<a href="javascript:x()">', 4 => '<p>hello</p>'];

            public function prepare(string $sql, string ...$args): string
            {
                return vsprintf(str_replace('%s', "'%s'", $sql), $args);
            }

            private static function like(string $sql, string $value): bool
            {
                preg_match_all("/LIKE '%(.+?)%'/", $sql, $m);
                foreach ($m[1] as $needle) {
                    if (stripos($value, $needle) !== false) {
                        return true;
                    }
                }
                return false;
            }

            /** @return list<string> */
            public function get_col(string $sql): array
            {
                return array_values(array_filter(array_keys($this->optionRows), fn (string $k): bool => self::like($sql, $this->optionRows[$k])));
            }

            /** @return list<array<string, string>> */
            public function get_results(string $sql, string $output): array
            {
                $ids = array_filter(array_keys($this->postRows), fn (int $id): bool => self::like($sql, $this->postRows[$id]));
                return array_values(array_map(static fn (int $id): array => ['ID' => (string) $id, 'post_type' => 'post'], $ids));
            }
        };
    }

    public function testEveryMarkerTheReadmeNamesIsSearchedForInTheDatabase(): void
    {
        $GLOBALS['wpdb'] = $this->database();
        self::assertSame(['o_php', 'o_echo', 'o_b64', 'o_eval'], $this->audit()->optionsWithCode()->evidence);
        self::assertSame(['post 1 (post)', 'post 2 (post)', 'post 3 (post)'], $this->audit()->injectedContent()->evidence);
    }
}
