# One public subnet is all a single-instance stack needs: the instance has an Elastic IP, PostgreSQL and Redis are containers on
# an internal Docker network (never on the VPC), and administration goes through SSM Session Manager (no SSH, no bastion).
# Moving to RDS/ElastiCache later means adding private subnets here (see docs/deploy-aws.md, "Scaling beyond one node").

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  az = var.availability_zone != "" ? var.availability_zone : data.aws_availability_zones.available.names[0]
}

# ---- Dedicated VPC (default) ------------------------------------------------------------------------------------------

resource "aws_vpc" "main" {
  count                = var.use_default_vpc ? 0 : 1
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = local.name }
}

resource "aws_internet_gateway" "main" {
  count  = var.use_default_vpc ? 0 : 1
  vpc_id = aws_vpc.main[0].id

  tags = { Name = local.name }
}

resource "aws_subnet" "public" {
  count                   = var.use_default_vpc ? 0 : 1
  vpc_id                  = aws_vpc.main[0].id
  cidr_block              = var.public_subnet_cidr
  availability_zone       = local.az
  map_public_ip_on_launch = false # the instance gets an Elastic IP instead

  tags = { Name = "${local.name}-public-${local.az}" }
}

resource "aws_route_table" "public" {
  count  = var.use_default_vpc ? 0 : 1
  vpc_id = aws_vpc.main[0].id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main[0].id
  }

  tags = { Name = "${local.name}-public" }
}

resource "aws_route_table_association" "public" {
  count          = var.use_default_vpc ? 0 : 1
  subnet_id      = aws_subnet.public[0].id
  route_table_id = aws_route_table.public[0].id
}

# The VPC's default security group: strip its rules so nothing uses it by accident.
resource "aws_default_security_group" "main" {
  count  = var.use_default_vpc ? 0 : 1
  vpc_id = aws_vpc.main[0].id
}

# ---- Or the account's default VPC -------------------------------------------------------------------------------------

data "aws_vpc" "default" {
  count   = var.use_default_vpc ? 1 : 0
  default = true
}

data "aws_subnet" "default" {
  count             = var.use_default_vpc ? 1 : 0
  vpc_id            = data.aws_vpc.default[0].id
  availability_zone = local.az
  default_for_az    = true
}

locals {
  vpc_id    = var.use_default_vpc ? data.aws_vpc.default[0].id : aws_vpc.main[0].id
  subnet_id = var.use_default_vpc ? data.aws_subnet.default[0].id : aws_subnet.public[0].id
}

# ---- Security group: HTTP/HTTPS in (Caddy), nothing else. No port 22: shell access is SSM Session Manager. -------------

resource "aws_security_group" "api" {
  name        = "${local.name}-api"
  description = "After Round 1 API: HTTP/HTTPS to Caddy only. No SSH (use SSM Session Manager)."
  vpc_id      = local.vpc_id

  tags = { Name = "${local.name}-api" }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_vpc_security_group_ingress_rule" "http" {
  security_group_id = aws_security_group.api.id
  description       = "HTTP (ACME challenges, redirect to HTTPS)"
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_ingress_rule" "https" {
  security_group_id = aws_security_group.api.id
  description       = "HTTPS (REST + SignalR WebSockets)"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_ingress_rule" "http3" {
  security_group_id = aws_security_group.api.id
  description       = "HTTP/3 (QUIC)"
  ip_protocol       = "udp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.api.id
  description       = "Outbound: ECR, S3, SSM, CloudWatch, Let's Encrypt, Bachs.io"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}
