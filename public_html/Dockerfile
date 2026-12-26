# syntax=docker/dockerfile:1
FROM php:8.3-fpm-alpine AS php-base

# System deps
RUN apk add --no-cache \
        git curl zip unzip bash \
        libpng-dev libzip-dev libwebp-dev libjpeg-turbo-dev freetype-dev \
        oniguruma-dev icu-dev \
        mysql-client \
        nodejs npm \
    && docker-php-ext-configure gd --with-jpeg --with-webp --with-freetype \
    && docker-php-ext-install pdo_mysql mbstring zip exif gd bcmath intl pcntl \
    && curl -sS https://getcomposer.org/installer | php -- --install-dir=/usr/local/bin --filename=composer

WORKDIR /var/www

# Composer install (cacheable layer)
COPY composer.json composer.lock ./
RUN composer install --no-dev --no-scripts --prefer-dist --optimize-autoloader --no-interaction

# Copy source + build frontend
COPY . .
RUN composer dump-autoload --optimize \
    && npm ci --no-audit --no-fund \
    && npm run build \
    && rm -rf node_modules \
    && mkdir -p storage/app/public storage/framework/{cache,sessions,views} storage/logs bootstrap/cache \
    && chown -R www-data:www-data storage bootstrap/cache \
    && chmod -R 775 storage bootstrap/cache

# PHP-FPM healthcheck script
COPY docker/healthcheck.sh /usr/local/bin/healthcheck.sh
RUN chmod +x /usr/local/bin/healthcheck.sh

EXPOSE 9000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD ["healthcheck.sh"]
CMD ["php-fpm"]
