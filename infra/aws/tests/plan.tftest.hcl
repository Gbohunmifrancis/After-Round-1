# Offline plan checks with a mocked AWS provider (no credentials needed): terraform test
mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_partition" {
    defaults = { partition = "aws" }
  }
  mock_data "aws_region" {
    defaults = { name = "eu-west-1" }
  }
  mock_data "aws_availability_zones" {
    defaults = { names = ["eu-west-1a", "eu-west-1b"] }
  }
  mock_data "aws_ssm_parameter" {
    defaults = { value = "ami-0123456789abcdef0" }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
  mock_resource "aws_ebs_volume" {
    defaults = { id = "vol-0123456789abcdef0" }
  }
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = { arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" }
  }
  mock_resource "aws_instance" {
    defaults = { arn = "arn:aws:ec2:eu-west-1:123456789012:instance/i-0123456789abcdef0" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::after-round-1-production-123456789012-eu-west-1" }
  }
  mock_resource "aws_ecr_repository" {
    defaults = { arn = "arn:aws:ecr:eu-west-1:123456789012:repository/after-round-1-api" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/mock" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:eu-west-1:123456789012:mock" }
  }
}

run "dedicated_vpc" {
  command = apply

  variables {
    api_domain      = "api.example.com"
    route53_zone_id = "Z123"
    alarm_email     = "ops@example.com"
  }

  assert {
    condition     = length(aws_vpc.main) == 1 && length(aws_route53_record.api) == 1 && length(aws_sns_topic_subscription.email) == 1
    error_message = "dedicated VPC, DNS record and email subscription expected"
  }
  assert {
    condition     = aws_instance.api.metadata_options[0].http_tokens == "required" && aws_instance.api.instance_type == "c7i.2xlarge"
    error_message = "IMDSv2 and the default instance type expected"
  }
  assert {
    condition     = aws_ebs_volume.data.encrypted && aws_ebs_volume.data.type == "gp3"
    error_message = "encrypted gp3 data volume expected"
  }
  assert {
    condition     = strcontains(aws_instance.api.user_data, "nvme-Amazon_Elastic_Block_Store_vol0123456789abcdef0")
    error_message = "user_data must find the data volume by id"
  }
  assert {
    condition     = output.deploy_bucket == "after-round-1-production-123456789012-eu-west-1"
    error_message = "bucket name"
  }
}

run "default_vpc_no_dns" {
  command = apply

  variables {
    use_default_vpc             = true
    create_github_oidc_provider = false
  }

  override_data {
    target = data.aws_vpc.default[0]
    values = { id = "vpc-default" }
  }
  override_data {
    target = data.aws_subnet.default[0]
    values = { id = "subnet-default" }
  }
  override_data {
    target = data.aws_iam_openid_connect_provider.github[0]
    values = { arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" }
  }

  assert {
    condition     = length(aws_vpc.main) == 0 && length(aws_route53_record.api) == 0 && aws_instance.api.subnet_id == "subnet-default"
    error_message = "default VPC and no DNS record expected"
  }
}
