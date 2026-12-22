<?php

declare(strict_types=1);

namespace WpHardening\Tests\Unit;

use Brain\Monkey\Functions;
use WpHardening\Controls\LoginLimiter;
use WpHardening\Controls\ServerRules;
use WpHardening\Controls\UserEnumeration;
use WpHardening\Controls\VersionDisclosure;
use WpHardening\Env\Paths;
use WpHardening\Integrations;
use WpHardening\Settings;
use WpHardening\Tests\FakeConstants;
use WpHardening\Tests\TestCase;

/** Other ways to ask for what a control refuses, all open to a visitor who has not logged in. */
final class AnonymousRequestsTest extends TestCase
{
    /** @var array<array-key, mixed> */
    private array $savedServer = [];

    protected function setUp(): void
    {
        parent::setUp();
        $this->savedServer = $_SERVER;
    }

    protected function tearDown(): void
    {
        $_SERVER = $this->savedServer;
        $_GET = [];
        unset($GLOBALS['wp_query']);
        parent::tearDown();
    }

    /**
     * The template loader runs a feed after template_redirect, and set_404() leaves both the feed
     * flag and the posts in place. So ?author=2&feed=rss2 answered 404 with a feed that names
     * author 2, and a theme without a 404 template listed the posts of that author.
     */
    public function testTheFeedOfAnAuthorAskedByIdIsNotSent(): void
    {
        $_GET = ['author' => '2', 'feed' => 'rss2'];
        $query = new \WP_Query();
        $query->is_feed = true;
        $query->posts = [(object) ['post_author' => 2]];
        $query->post_count = 1;
        $GLOBALS['wp_query'] = $query;
        Functions\expect('status_header')->once()->with(404);
        Functions\expect('nocache_headers')->once();

        (new UserEnumeration())->blockAuthorQuery();

        self::assertTrue($query->is404);
        self::assertFalse($query->is_feed);
        self::assertSame([], $query->posts);
        self::assertSame(0, $query->post_count);
    }

    /**
     * /wp-blog-header.php?author=2&feed=rss2 runs WordPress without the theme. The template loader
     * then skips template_redirect and still sends the feed. The "wp" action fires in both cases.
     */
    public function testTheAuthorQueryIsAlsoRefusedWhenNoThemeIsLoaded(): void
    {
        $control = new UserEnumeration();
        $control->register();
        self::assertNotFalse(has_action('wp', [$control, 'blockAuthorQuery']));
        self::assertNotFalse(has_action('template_redirect', [$control, 'blockAuthorQuery']));
    }

    public function testTheFeedOfTheSiteIsLeftAlone(): void
    {
        $_GET = ['feed' => 'rss2'];
        $query = new \WP_Query();
        $query->is_feed = true;
        $query->post_count = 1;
        $GLOBALS['wp_query'] = $query;

        (new UserEnumeration())->blockAuthorQuery();

        self::assertTrue($query->is_feed);
        self::assertSame(1, $query->post_count);
    }

    /**
     * The PHP location in nginx's own FastCGI example is `~ [^/]\.php(/|$)`, so there
     * /xmlrpc.php/x runs xmlrpc.php, and an exact location does not match that address.
     */
    public function testNginxRefusesXmlrpcWithATrailingPath(): void
    {
        $root = $this->tempDir();
        foreach (['' => '', '/wp' => '/wp'] as $site => $prefix) {
            $paths = new Paths($root, $root . '/wp-content', $root . '/wp-content/uploads', $root . '/wp-content/mu-plugins', null, $prefix . '/wp-content/uploads', $site);
            $block = (new ServerRules($paths, new Integrations(new FakeConstants(), Settings::fromArray([])), []))->nginxBlock();
            foreach (['/xmlrpc.php', '/xmlrpc.php/', '/xmlrpc.php/x', '/xmlrpc.php/x.php'] as $uri) {
                self::assertTrue(self::nginxDenies($block, $prefix . $uri), $prefix . $uri);
            }
            foreach (['/readme.html', '/wp-content/uploads/a.php', '/wp-content/uploads/a.PHP'] as $uri) {
                self::assertTrue(self::nginxDenies($block, $prefix . $uri), $prefix . $uri);
            }
            foreach (['/', '/index.php', '/index.php/xmlrpc.php', '/xmlrpc.phpx', '/wp-content/uploads/a.jpg'] as $uri) {
                self::assertFalse(self::nginxDenies($block, $prefix . $uri), $prefix . $uri);
            }
        }
    }

    /**
     * How nginx picks among the locations of the block: the exact one, else the longest prefix.
     * All the prefix locations here are ^~, which keeps the regular expressions of the site out.
     */
    private static function nginxDenies(string $block, string $uri): bool
    {
        preg_match_all('/^location (=|\^~) (\S+) \{(.*?)\}$/ms', $block, $found, PREG_SET_ORDER);
        $best = null;
        foreach ($found as [, $modifier, $path, $body]) {
            if ($modifier === '=' && $path === $uri) {
                return trim($body) === 'deny all;';
            }
            if ($modifier === '^~' && str_starts_with($uri, $path) && \strlen($path) > \strlen($best[0] ?? '')) {
                $best = [$path, $body];
            }
        }
        if ($best === null) {
            return false;
        }
        if (preg_match('/location ~\* (\S+) \{ deny all; \}?/', $best[1], $inner) === 1) {
            return preg_match('~' . $inner[1] . '~i', $uri) === 1;
        }
        return trim($best[1]) === 'deny all;';
    }

    /**
     * Azure Application Gateway writes X-Forwarded-For as address:port. Read as no address, none of
     * the failed logins behind it was counted, and Site Health still said that the limit was on.
     */
    public function testAnAddressWithAPortFromTheProxyIsCounted(): void
    {
        $this->transients();
        $_SERVER['REMOTE_ADDR'] = '10.0.0.4';
        $limiter = new LoginLimiter(Settings::fromArray(['login_max_attempts' => 3, 'login_proxy_header' => 'HTTP_X_FORWARDED_FOR']), static fn (): int => 1_700_000_000);
        $written = [
            '198.51.100.1, 203.0.113.9:51234' => '203.0.113.9',
            '[2001:db8::9]:443' => '2001:db8::9',
            '[2001:db8::9]' => '2001:db8::9',
            '2001:db8::9' => '2001:db8::9',
            '203.0.113.9' => '203.0.113.9',
            '203.0.113.9:x' => null,
            'unknown' => null,
        ];
        foreach ($written as $header => $address) {
            self::assertSame($address, $limiter->clientIp(['HTTP_X_FORWARDED_FOR' => $header]), $header);
        }
        // The port changes with every connection. The address does not.
        foreach ([50001, 50002, 50003] as $port) {
            $_SERVER['HTTP_X_FORWARDED_FOR'] = '203.0.113.9:' . $port;
            $limiter->recordFailure('editor');
        }
        $_SERVER['HTTP_X_FORWARDED_FOR'] = '203.0.113.9:50004';
        self::assertInstanceOf(\WP_Error::class, $limiter->gate(null));
    }

    /** Since WordPress 6.5 a script module takes the core version as its ?ver= when it names none. */
    public function testTheVersionIsHiddenInScriptModulesToo(): void
    {
        $control = new VersionDisclosure(static fn (): string => 'key');
        $control->register();
        self::assertNotFalse(has_filter('script_module_loader_src', [$control, 'filterSrc']));
    }
}
