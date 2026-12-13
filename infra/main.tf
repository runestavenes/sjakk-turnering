terraform {
  required_version = ">= 1.6.0"

  backend "azurerm" {}

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
  }
}

provider "azurerm" {
  features {}
}

resource "azurerm_resource_group" "app" {
  name     = var.resource_group_name
  location = var.location

  lifecycle {
    ignore_changes = [tags]
  }
}

resource "azurerm_service_plan" "app" {
  name                = "${var.app_service_name}-plan"
  resource_group_name = azurerm_resource_group.app.name
  location            = coalesce(var.app_service_location, azurerm_resource_group.app.location)
  os_type             = "Linux"
  sku_name            = var.app_service_sku
}

resource "azurerm_storage_account" "app" {
  name                       = var.storage_account_name
  resource_group_name        = azurerm_resource_group.app.name
  location                   = azurerm_resource_group.app.location
  account_tier               = "Standard"
  account_replication_type   = "LRS"
  min_tls_version            = "TLS1_2"
  https_traffic_only_enabled = true

  blob_properties {
    versioning_enabled = true
  }
}

resource "azurerm_storage_container" "tournaments" {
  name                  = "tournament-data"
  storage_account_id    = azurerm_storage_account.app.id
  container_access_type = "private"
}

resource "azurerm_linux_web_app" "api" {
  name                = var.app_service_name
  resource_group_name = azurerm_resource_group.app.name
  location            = coalesce(var.app_service_location, azurerm_resource_group.app.location)
  service_plan_id     = azurerm_service_plan.app.id
  https_only          = true

  site_config {
    always_on                         = var.app_service_sku != "F1"
    health_check_path                 = "/api/health"
    health_check_eviction_time_in_min = 10

    application_stack {
      node_version = "22-lts"
    }
  }

  app_settings = {
    "ADMIN_CODE"                      = var.admin_code
    "NODE_ENV"                        = "production"
    "SESSION_SECRET"                  = var.session_secret
    "AZURE_STORAGE_CONNECTION_STRING" = azurerm_storage_account.app.primary_connection_string
    "AZURE_STORAGE_CONTAINER"         = azurerm_storage_container.tournaments.name
    "CORS_ORIGINS"                    = var.github_pages_origin
    "SCM_DO_BUILD_DURING_DEPLOYMENT"  = "true"
    "WEBSITE_NODE_DEFAULT_VERSION"    = "~22"
  }
}