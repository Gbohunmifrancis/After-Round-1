variable "region" {
  description = "AWS region. eu-west-1 (Ireland) is the default; af-south-1 (Cape Town) is the AWS region closest to Nigeria (measure latency from your players first), an opt-in region (enable it in the account first) and roughly 20% more expensive."
  type        = string
  default     = "eu-west-1"
}

variable "project" {
  description = "Name prefix for every resource. Also the first segment of the SSM parameter path (/<project>/<environment>/...)."
  type        = string
  default     = "after-round-1"
}

variable "environment" {
  description = "Environment name. Must match the GitHub Environment the deploy workflow uses (production)."
  type        = string
  default     = "production"
}

variable "github_repository" {
  description = "owner/repo allowed to assume the deploy role (case-sensitive, as GitHub reports it)."
  type        = string
  default     = "Gbohunmifrancis/After-Round-1"
}

variable "github_environment" {
  description = "GitHub Environment allowed to assume the deploy role."
  type        = string
  default     = "production"
}

variable "github_branch" {
  description = "Branch allowed to assume the deploy role from jobs that do not use an environment."
  type        = string
  default     = "main"
}

variable "create_github_oidc_provider" {
  description = "Create the token.actions.githubusercontent.com OIDC provider. An account can have only one: set false if it already exists (it is then looked up)."
  type        = bool
  default     = true
}

# ---- Network ---------------------------------------------------------------------------------------------------------

variable "use_default_vpc" {
  description = "Put the instance in the account's default VPC instead of creating a dedicated one."
  type        = bool
  default     = false
}

variable "vpc_cidr" {
  description = "CIDR of the dedicated VPC (ignored with use_default_vpc)."
  type        = string
  default     = "10.40.0.0/16"
}

variable "public_subnet_cidr" {
  description = "CIDR of the public subnet (ignored with use_default_vpc)."
  type        = string
  default     = "10.40.1.0/24"
}

variable "availability_zone" {
  description = "AZ for the instance and its data volume (they must share one). Empty = the region's first AZ."
  type        = string
  default     = ""
}

# ---- Instance --------------------------------------------------------------------------------------------------------

variable "instance_type" {
  description = "EC2 instance type. One instance runs the whole stack (Caddy, API, PostgreSQL, Redis), so size it up, not out. c7i.2xlarge = 8 vCPU / 16 GiB. The capacity load test decides the final size; if you change the memory size, adjust the PG_*/REDIS_*/*_MEM_LIMIT values (docs/deploy-aws.md)."
  type        = string
  default     = "c7i.2xlarge"
}

variable "ami_ssm_parameter" {
  description = "Public SSM parameter that resolves the AMI (Amazon Linux 2023, x86_64; the API image is built for linux/amd64). The AMI is read at creation only: later AMI releases do not replace the instance."
  type        = string
  default     = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

variable "root_volume_size_gb" {
  description = "Root volume (OS, Docker binaries). Container data is on the data volume."
  type        = number
  default     = 30
}

variable "data_volume_size_gb" {
  description = "Data volume mounted at /data: Docker's data-root (images, PostgreSQL/Redis/uploads/Caddy volumes) and the deploy directory. Can be grown later without downtime (then run xfs_growfs /data)."
  type        = number
  default     = 100
}

variable "data_volume_iops" {
  description = "gp3 IOPS for the data volume (3000 is the free baseline, up to 16000)."
  type        = number
  default     = 3000
}

variable "data_volume_throughput" {
  description = "gp3 throughput in MiB/s for the data volume (125 is the free baseline, up to 1000)."
  type        = number
  default     = 125
}

variable "termination_protection" {
  description = "Enable EC2 termination protection (disable it before `terraform apply -replace=aws_instance.api`)."
  type        = bool
  default     = true
}

variable "compose_version" {
  description = "Docker Compose plugin version installed on the instance (GitHub release tag)."
  type        = string
  default     = "v5.3.1"
}

# ---- Domain ----------------------------------------------------------------------------------------------------------

variable "api_domain" {
  description = "Public host name of the API, e.g. api.afterround1.com. Caddy gets its HTTPS certificate for it."
  type        = string
  default     = ""
}

variable "route53_zone_id" {
  description = "Route 53 hosted zone id for api_domain. Empty = manage DNS yourself (an A record for api_domain -> the Elastic IP)."
  type        = string
  default     = ""
}

# ---- Data protection -------------------------------------------------------------------------------------------------

variable "snapshot_retain_count" {
  description = "Daily EBS snapshots of the data volume to keep."
  type        = number
  default     = 14
}

variable "snapshot_time_utc" {
  description = "Daily snapshot time (HH:MM UTC). The nightly pg_dump runs at 02:30 UTC."
  type        = string
  default     = "03:30"
}

variable "backup_retention_days" {
  description = "Days to keep nightly PostgreSQL dumps in S3."
  type        = number
  default     = 30
}

variable "release_retention_days" {
  description = "Days to keep release bundles in S3 (rollback by redeploying an older commit needs its bundle)."
  type        = number
  default     = 180
}

variable "ecr_keep_images" {
  description = "Number of API images to keep in ECR (older ones are expired)."
  type        = number
  default     = 20
}

# ---- Monitoring ------------------------------------------------------------------------------------------------------

variable "alarm_email" {
  description = "Email subscribed to the alarm topic (confirm the subscription email AWS sends). Empty = no subscription."
  type        = string
  default     = ""
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for container, system and deploy logs."
  type        = number
  default     = 30
}

variable "cpu_alarm_threshold" {
  description = "CPU % that raises an alarm (sustained 10 minutes)."
  type        = number
  default     = 80
}

variable "memory_alarm_threshold" {
  description = "Memory used % that raises an alarm."
  type        = number
  default     = 85
}

variable "disk_alarm_threshold" {
  description = "Disk used % (root and /data) that raises an alarm."
  type        = number
  default     = 80
}
