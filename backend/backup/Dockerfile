FROM postgres:19-alpine

# Install cron
RUN apk add --no-cache busybox-suid

# Setup directories
WORKDIR /app
RUN mkdir -p /backups /app

# Copy scripts
COPY backup.sh /app/backup.sh
RUN chmod +x /app/backup.sh

# Setup Cron
# Run every Sunday at 02:00 AM
RUN echo "0 2 * * 0 /app/backup.sh >> /var/log/cron.log 2>&1" > /var/spool/cron/crontabs/root

# Create log file
RUN touch /var/log/cron.log

# Run cron in foreground
CMD ["crond", "-f", "-l", "8"]
