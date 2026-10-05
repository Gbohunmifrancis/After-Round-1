# Optional: with a Route 53 hosted zone, point api_domain at the Elastic IP here. Otherwise create the A record at your DNS
# provider (the `public_ip` output) before the first deploy, so Caddy can obtain the HTTPS certificate.
resource "aws_route53_record" "api" {
  count   = var.route53_zone_id != "" && var.api_domain != "" ? 1 : 0
  zone_id = var.route53_zone_id
  name    = var.api_domain
  type    = "A"
  ttl     = 300
  records = [aws_eip.api.public_ip]
}
