# One strong instance runs the whole compose stack (Caddy -> API -> PostgreSQL + Redis). The API keeps live matches, rooms and
# presence in process, so it scales up, not out (docs/deploy-aws.md explains the path beyond one node).
#
# State that must survive the instance lives on a separate encrypted data volume mounted at /data: Docker's data-root (so the
# PostgreSQL, Redis, uploads and Caddy certificate volumes, and the containers themselves), plus the deploy directory. Replacing
# the instance (new AMI, new type, a dead host) re-attaches the same volume and the stack comes back with its data.

data "aws_ssm_parameter" "ami" {
  name = var.ami_ssm_parameter
}

resource "aws_ebs_volume" "data" {
  availability_zone = local.az
  type              = "gp3"
  size              = var.data_volume_size_gb
  iops              = var.data_volume_iops
  throughput        = var.data_volume_throughput
  encrypted         = true

  tags = {
    Name = "${local.name}-data"
    # Daily snapshots (dlm.tf) select the volume by this tag.
    Snapshot = "${local.name}-data"
  }

  lifecycle {
    # The database lives here. Never let Terraform delete it (remove this line deliberately if you really mean to).
    prevent_destroy = true
  }
}

resource "aws_instance" "api" {
  ami                     = data.aws_ssm_parameter.ami.value
  instance_type           = var.instance_type
  subnet_id               = local.subnet_id
  availability_zone       = local.az
  vpc_security_group_ids  = [aws_security_group.api.id]
  iam_instance_profile    = aws_iam_instance_profile.instance.name
  monitoring              = true # detailed (1-minute) CloudWatch metrics
  ebs_optimized           = true
  disable_api_termination = var.termination_protection

  user_data = templatefile("${path.module}/user_data.sh.tftpl", {
    region           = local.region
    elastic_ip       = aws_eip.api.public_ip
    data_volume_id   = aws_ebs_volume.data.id
    compose_version  = var.compose_version
    log_group_prefix = local.log_prefix
  })

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required" # IMDSv2 only
    http_put_response_hop_limit = 1          # containers (one hop further) cannot read the instance role's credentials
  }

  maintenance_options {
    auto_recovery = "default"
  }

  root_block_device {
    volume_type           = "gp3"
    volume_size           = var.root_volume_size_gb
    encrypted             = true
    delete_on_termination = true
    tags                  = { Name = "${local.name}-root" }
  }

  tags = { Name = local.name }

  lifecycle {
    # A newer AMI or edited bootstrap script must not silently replace or restart production. Roll them out on purpose with
    # `terraform apply -replace=aws_instance.api` (the data volume, Elastic IP and everything on /data carry over).
    ignore_changes = [ami, user_data]
  }
}

resource "aws_volume_attachment" "data" {
  device_name = "/dev/sdf" # appears as an NVMe device; user_data finds it by volume id
  volume_id   = aws_ebs_volume.data.id
  instance_id = aws_instance.api.id

  # Stop the instance before detaching (instance replacement), so PostgreSQL shuts down cleanly first.
  stop_instance_before_detaching = true
}

resource "aws_eip" "api" {
  domain = "vpc"

  tags = { Name = local.name }
}

resource "aws_eip_association" "api" {
  instance_id   = aws_instance.api.id
  allocation_id = aws_eip.api.id
}
