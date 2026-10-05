terraform {
  required_version = ">= 1.6"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }

  # State: local by default (terraform.tfstate in this folder, gitignored; keep it safe, it is the only record of what was
  # created). For a team, copy backend.tf.example to backend.tf, create the bucket once, and run
  # `terraform init -migrate-state`. See docs/deploy-aws.md.
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project     = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
      Repository  = var.github_repository
    }
  }
}

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  name       = "${var.project}-${var.environment}"
  account_id = data.aws_caller_identity.current.account_id
  partition  = data.aws_partition.current.partition
  region     = data.aws_region.current.name

  # Everything the API reads at deploy time lives under this SSM Parameter Store path (SecureString for secrets).
  ssm_prefix = "/${var.project}/${var.environment}"
  # CloudWatch Logs groups: <log_prefix>/containers, /host, /deploy.
  log_prefix = "/${var.project}/${var.environment}"
}
