<?php

declare(strict_types=1);

namespace WpHardening\Cli;

final class WpCliOutput implements Output
{
    public function line(string $text): void
    {
        \WP_CLI::line($text);
    }

    public function table(array $rows, array $fields): void
    {
        $visible = static fn (mixed $cell): mixed => \is_string($cell) ? self::visible($cell) : $cell;
        \WP_CLI\Utils\format_items('table', array_map(static fn (array $row): array => array_map($visible, $row), $rows), $fields);
    }

    /**
     * Control characters written as \x1b. Evidence holds file names from disk, and an escape
     * sequence in one could erase the row that reports it. JSON output escapes them already.
     */
    private static function visible(string $text): string
    {
        return (string) preg_replace_callback(
            '/[\x00-\x1F\x7F]|\xC2[\x80-\x9F]/',
            static fn (array $m): string => \sprintf('\x%02x', \ord(substr($m[0], -1))),
            $text,
        );
    }

    public function json(mixed $data): void
    {
        // Evidence holds file names from disk, which need not be UTF-8. Without the substitute
        // flag one such name makes json_encode() return false and the whole report vanish.
        \WP_CLI::line(json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR));
    }

    public function error(string $message): never
    {
        \WP_CLI::error($message);
        exit(1);
    }

    public function halt(int $code): never
    {
        \WP_CLI::halt($code);
        exit($code);
    }
}
