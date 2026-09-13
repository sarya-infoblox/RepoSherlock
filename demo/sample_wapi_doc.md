# NIOS WAPI Reference Guide

## Overview
The Web API (WAPI) provides a RESTful interface to manage Infoblox NIOS Grid objects.
Base URL: https://<grid-master>/wapi/v2.12/

## Authentication
All requests require HTTP Basic Authentication.
Username and password must be sent with every request.

## Creating a DNS A Record
POST /wapi/v2.12/record:a
Required fields:
- name: FQDN of the record (e.g. "host.example.com")
- ipv4addr: IPv4 address (e.g. "192.168.1.10")
- view: DNS view (default: "default")

Example:
POST /wapi/v2.12/record:a
{"name": "web01.example.com", "ipv4addr": "192.168.1.50", "view": "default"}

## Creating a Fixed Address (DHCP Reservation)
POST /wapi/v2.12/fixedaddress
Required fields:
- ipv4addr: IP address to reserve
- mac: MAC address of the device
- network: Network in CIDR notation

## Common Error Codes
- 400: Bad request — check required fields
- 401: Authentication failed
- 404: Object not found — verify the object type and reference
- 409: Conflict — object already exists

## Network Management
GET /wapi/v2.12/network?network=192.168.1.0/24
Returns the network object including DHCP ranges and utilisation.

## DHCP Pool Exhaustion
When a DHCP pool is fully allocated, the API returns:
{"text": "No available IP addresses in the requested range"}
Solution: Expand the DHCP range or add a secondary pool.

## Extensible Attributes
Extensible attributes (EAs) can be attached to any object:
PUT /wapi/v2.12/<object_ref>
{"extattrs": {"Site": {"value": "NYC"}, "Environment": {"value": "Production"}}}

## TTL Management
TTL can be set on DNS records:
- Set: {"ttl": 3600, "use_ttl": true}
- Unset: {"use_ttl": false}
Note: Omitting ttl does not unset it. You must explicitly set use_ttl to false.
