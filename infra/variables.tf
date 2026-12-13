variable "resource_group_name" {
  description = "Resource group for the chess tournament service."
  type        = string
}

variable "app_service_name" {
  description = "Globally unique Azure App Service name."
  type        = string
}

variable "storage_account_name" {
  description = "Globally unique lowercase Azure Storage account name (3-24 characters)."
  type        = string
}

variable "location" {
  description = "Azure region for the application resources."
  type        = string
  default     = "norwayeast"
}

variable "app_service_location" {
  description = "Optional Azure region for App Service, if different from the resource group and storage."
  type        = string
  default     = null
}

variable "app_service_sku" {
  description = "App Service plan SKU. B1 is production-capable; F1 has free-tier limits."
  type        = string
  default     = "B1"
}

variable "github_pages_origin" {
  description = "Exact deployed GitHub Pages origin, for example https://owner.github.io."
  type        = string
}

variable "admin_code" {
  description = "Secret code required to obtain an administrator token."
  type        = string
  sensitive   = true

  validation {
    condition     = length(var.admin_code) >= 12
    error_message = "Use an administrator code with at least 12 characters."
  }
}

variable "session_secret" {
  description = "Long random secret used to sign player and admin tokens."
  type        = string
  sensitive   = true

  validation {
    condition     = length(var.session_secret) >= 32
    error_message = "Use a session secret with at least 32 characters."
  }
}