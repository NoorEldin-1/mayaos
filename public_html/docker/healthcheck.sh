#!/bin/sh
# php-fpm answers to its FastCGI status page on port 9000
SCRIPT_NAME=/healthcheck SCRIPT_FILENAME=/healthcheck REQUEST_METHOD=GET cgi-fcgi -bind -connect 127.0.0.1:9000 >/dev/null 2>&1 || exit 1
exit 0
