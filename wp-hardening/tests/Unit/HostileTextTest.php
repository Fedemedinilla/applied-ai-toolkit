<?php

declare(strict_types=1);

namespace WpHardening\Tests\Unit;

use Brain\Monkey\Functions;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use WpHardening\Admin\SettingsPage;
use WpHardening\Audit\Audit;
use WpHardening\Cli\WpCliOutput;
use WpHardening\Settings;
use WpHardening\Tests\TestCase;

/** Text the plugin did not write: a line of the settings form, a file name on a hacked site, its .htaccess. */
final class HostileTextTest extends TestCase
{
    /** @return list<string> */
    private function notices(string $allowlist): array
    {
        $messages = [];
        Functions\when('add_settings_error')->alias(static function (string $setting, string $code, string $message) use (&$messages): void {
            $messages[] = $message;
        });
        (new SettingsPage([], Settings::fromArray([])))->sanitize(['login_allowlist' => $allowlist]);
        return $messages;
    }

    /** settings_errors() prints the message as HTML, and the notice waits in a transient that any administrator's page reads. */
    public function testTheNoticeAboutADroppedLineIsEscaped(): void
    {
        $messages = $this->notices('<svg/onload=alert(1)>');
        self::assertCount(1, $messages);
        self::assertStringNotContainsString('<', $messages[0]);
        self::assertStringContainsString('&lt;svg/onload=alert(1)&gt;', $messages[0]);
    }

    /** esc_html() returns nothing for a text that is not UTF-8, so a letter cut in half would empty the notice. */
    public function testTheNoticeNeverCutsALetterInHalf(): void
    {
        $messages = $this->notices(str_repeat('a', 63) . 'ññ');
        self::assertStringEndsWith(str_repeat('a', 63) . 'ñ', $messages[0]);
        self::assertTrue(mb_check_encoding($messages[0], 'UTF-8'));
    }

    /**
     * Who plants a file also picks its name, and `wp harden audit` prints it. An escape sequence in
     * the name can wipe the row that reports the file.
     */
    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testTheAuditTablePrintsControlCharactersAsText(): void
    {
        $printed = [];
        Functions\when('WP_CLI\Utils\format_items')->alias(static function (string $format, array $rows, array $fields) use (&$printed): void {
            $printed = $rows;
        });
        $name = "2026/a.php\x1B[1A\x1B[2K\r\n\x07\x7F\u{009B}2K-ñandú-\xE9.php";
        (new WpCliOutput())->table([['id' => 'INT-02', 'evidence' => $name]], ['id', 'evidence']);
        self::assertSame([['id' => 'INT-02', 'evidence' => '2026/a.php\x1b[1A\x1b[2K\x0d\x0a\x07\x7f\x9b2K-ñandú-' . "\xE9.php"]], $printed);
    }

    /** The README lists these lines: rewrite to another host, and PHP mapped to an image extension. */
    public function testTheOtherFormsOfAnInjectedRuleAreFound(): void
    {
        $handler = 'PHP handler for an image or text extension';
        $cases = [
            'RewriteRule ^(.*)$ "https://spam.example/$1" [R=302,L]' => [[1, 'rewrite to another host']],
            'RewriteRule "^a b$" https://spam.example/ [L]' => [[1, 'rewrite to another host']],
            'AddHandler application/x-httpd-php jpg' => [[1, $handler]],
            'AddType application/x-httpd-php .html png' => [[1, $handler]],
            "<FilesMatch \"\\.(jpe?g|png)$\">\n  SetHandler application/x-httpd-php\n</FilesMatch>" => [[2, $handler]],
            "<Files logo.png>\nForceType application/x-httpd-php\n</Files>" => [[2, $handler]],
        ];
        foreach ($cases as $text => $expected) {
            self::assertSame($expected, Audit::suspiciousLines($text, false), $text);
        }
    }

    /**
     * This check runs in Site Health, inside a web request. A line of 200,000 characters took 7 s of
     * CPU and grew with the square of its length, and the audit reads up to 1 MiB of the file.
     */
    public function testALongLineDoesNotStallTheCheck(): void
    {
        $line = 'AddType ' . str_repeat('php', 66_000);
        $before = getrusage();
        $found = Audit::suspiciousLines($line . "\nAddHandler application/x-httpd-php jpg", false);
        $after = getrusage();
        self::assertSame([[2, 'PHP handler for an image or text extension']], $found);
        $seconds = $after['ru_utime.tv_sec'] - $before['ru_utime.tv_sec'] + ($after['ru_utime.tv_usec'] - $before['ru_utime.tv_usec']) / 1e6;
        self::assertLessThan(1.0, $seconds);
    }

    public function testOrdinaryRulesAreNotReported(): void
    {
        $ordinary = [
            'RewriteRule . /index.php [L]',
            'RewriteRule "^a b$" /c [L]',
            'AddType font/woff2 woff2',
            'AddType image/webp webp',
            'AddHandler application/x-httpd-ea-php82 .php .php8 .phtml',
            "<FilesMatch \"\\.(php4|php5|php|phtml)$\">\n  SetHandler application/x-lsphp82\n</FilesMatch>",
            "<FilesMatch \"\\.(jpg|png)$\">\n  Header set Cache-Control \"max-age=1\"\n</FilesMatch>\nSetHandler application/x-httpd-php",
        ];
        foreach ($ordinary as $text) {
            self::assertSame([], Audit::suspiciousLines($text, false), $text);
        }
    }
}
