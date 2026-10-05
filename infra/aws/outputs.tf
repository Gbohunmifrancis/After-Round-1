# scripts/setup-github-aws.sh reads these (terraform output -json) to configure the GitHub `production` environment.

output "region" {
  description = "AWS region (GitHub variable AWS_REGION)."
  value       = local.region
}

output "environment" {
  description = "Environment name (GitHub Environment and SSM path segment)."
  value       = var.environment
}

output "instance_id" {
  description = "EC2 instance the deploy runs on (GitHub variable EC2_INSTANCE_ID)."
  value       = aws_instance.api.id
}

output "public_ip" {
  description = "Elastic IP: point the api_domain A record here."
  value       = aws_eip.api.public_ip
}

output "github_role_arn" {
  description = "Role GitHub Actions assumes through OIDC (GitHub variable AWS_ROLE_ARN)."
  value       = aws_iam_role.github_deploy.arn
}

output "ecr_repository_url" {
  description = "API image repository (GitHub variable ECR_REPOSITORY)."
  value       = aws_ecr_repository.api.repository_url
}

output "deploy_bucket" {
  description = "Release bundles and backups (GitHub variable DEPLOY_BUCKET)."
  value       = aws_s3_bucket.deploy.bucket
}

output "ssm_parameter_prefix" {
  description = "SSM Parameter Store path holding the app's settings and secrets (<prefix>/env/<NAME>)."
  value       = local.ssm_prefix
}

output "api_domain" {
  description = "API host name, if set in Terraform (GitHub variable API_DOMAIN)."
  value       = var.api_domain
}

output "alarm_topic_arn" {
  description = "SNS topic receiving the alarms (subscribe more endpoints here)."
  value       = aws_sns_topic.alarms.arn
}

output "data_volume_id" {
  description = "EBS data volume (PostgreSQL, Redis, uploads, certificates)."
  value       = aws_ebs_volume.data.id
}

output "session_manager_command" {
  description = "Open a shell on the instance (needs the Session Manager plugin for the AWS CLI)."
  value       = "aws ssm start-session --region ${local.region} --target ${aws_instance.api.id}"
}
