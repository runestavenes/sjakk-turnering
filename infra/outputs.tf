output "api_url" {
  value = "https://${azurerm_linux_web_app.api.default_hostname}"
}

output "storage_account_name" {
  value = azurerm_storage_account.app.name
}

output "tournament_container_name" {
  value = azurerm_storage_container.tournaments.name
}