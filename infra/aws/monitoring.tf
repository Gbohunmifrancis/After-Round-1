# Alarms -> SNS -> email. Status-check alarms also act: a failed system check recovers the instance onto healthy hardware (same
# id, IP, volumes), a failed instance check reboots it.

resource "aws_sns_topic" "alarms" {
  name = "${local.name}-alarms"
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alarm_email != "" ? 1 : 0
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

# ---- Log groups (the CloudWatch agent and SSM Run Command write into these) ------------------------------------------------

resource "aws_cloudwatch_log_group" "containers" {
  name              = "${local.log_prefix}/containers"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "host" {
  name              = "${local.log_prefix}/host"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "deploy" {
  name              = "${local.log_prefix}/deploy"
  retention_in_days = var.log_retention_days
}

# ---- Instance health ---------------------------------------------------------------------------------------------------

locals {
  alarm_actions = [aws_sns_topic.alarms.arn]
  instance_dims = { InstanceId = aws_instance.api.id }
}

resource "aws_cloudwatch_metric_alarm" "system_status" {
  alarm_name          = "${local.name}-system-status-check"
  alarm_description   = "The underlying host failed its status check: EC2 recovers the instance onto healthy hardware."
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_System"
  dimensions          = local.instance_dims
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 2
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  alarm_actions       = concat(local.alarm_actions, ["arn:${local.partition}:automate:${local.region}:ec2:recover"])
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "instance_status" {
  alarm_name          = "${local.name}-instance-status-check"
  alarm_description   = "The instance failed its status check (OS hung, out of memory, ...): it is rebooted."
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_Instance"
  dimensions          = local.instance_dims
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 3
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  alarm_actions       = concat(local.alarm_actions, ["arn:${local.partition}:automate:${local.region}:ec2:reboot"])
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "ebs_status" {
  alarm_name          = "${local.name}-attached-ebs-status-check"
  alarm_description   = "An attached EBS volume (root or data) is impaired."
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_AttachedEBS"
  dimensions          = local.instance_dims
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 3
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "cpu" {
  alarm_name          = "${local.name}-cpu-high"
  alarm_description   = "CPU above ${var.cpu_alarm_threshold}% for 10 minutes: the instance is near capacity (scale up)."
  namespace           = "AWS/EC2"
  metric_name         = "CPUUtilization"
  dimensions          = local.instance_dims
  statistic           = "Average"
  period              = 60
  evaluation_periods  = 10
  threshold           = var.cpu_alarm_threshold
  comparison_operator = "GreaterThanThreshold"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

# ---- From the CloudWatch agent (CWAgent namespace) ----------------------------------------------------------------------

resource "aws_cloudwatch_metric_alarm" "memory" {
  alarm_name          = "${local.name}-memory-high"
  alarm_description   = "Memory used above ${var.memory_alarm_threshold}% for 10 minutes."
  namespace           = "CWAgent"
  metric_name         = "mem_used_percent"
  dimensions          = local.instance_dims
  statistic           = "Average"
  period              = 60
  evaluation_periods  = 10
  threshold           = var.memory_alarm_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "breaching" # no data = the agent (or the box) is down
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "disk" {
  for_each = toset(["/", "/data"])

  alarm_name          = "${local.name}-disk-${each.key == "/" ? "root" : "data"}-high"
  alarm_description   = "Disk ${each.key} above ${var.disk_alarm_threshold}% used. Grow the volume (docs/deploy-aws.md)."
  namespace           = "CWAgent"
  metric_name         = "disk_used_percent"
  dimensions          = { InstanceId = aws_instance.api.id, path = each.key }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 2
  threshold           = var.disk_alarm_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

# ---- Backups: deploy/ec2/backup.sh publishes AfterRound1/BackupSucceeded=1 after every successful nightly dump -----------

resource "aws_cloudwatch_metric_alarm" "backup" {
  alarm_name          = "${local.name}-backup-missing"
  alarm_description   = "No successful PostgreSQL backup to S3 in the last 24 hours (see the ${local.log_prefix}/host logs)."
  namespace           = "AfterRound1"
  metric_name         = "BackupSucceeded"
  dimensions          = { Environment = var.environment }
  statistic           = "Sum"
  period              = 86400
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}
