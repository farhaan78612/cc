# Complex Connect API Documentation

## Overview

This is a comprehensive backend API for a complex/residential management mobile application built with Node.js, Express, TypeScript, and Prisma. The system manages residential complexes, units, residents, issues, amenities, voting, documents, and notifications.

## Architecture

### Tech Stack
- **Runtime**: Node.js with TypeScript
- **Framework**: Express.js
- **Database**: PostgreSQL with Prisma ORM
- **Authentication**: JWT tokens
- **File Storage**: Supabase Storage
- **Push Notifications**: Firebase Admin SDK
- **Scheduling**: Node-cron for automated tasks
- **Deployment**: Vercel compatible

### Key Features
- Multi-role user management (Managing Agents, Residents, Owners, Trustees)
- Complex and unit management
- Issue tracking and resolution
- Amenity booking system
- Document management with file uploads
- Voting system for complex decisions
- Push notifications
- Real-time activity tracking

## Database Schema

### Core Models

#### User
- **Roles**: `managingAgent`, `resident`, `owner`, `trustee`
- **Fields**: email, password (hashed), fullName, phone, countryCode
- **Relationships**: Can manage complexes, own/reside in units, report issues

#### Complex
- **Purpose**: Represents a residential complex/building
- **Key Fields**: name, address
- **Relationships**: Has managing agent, trustees, units, amenities

#### Unit
- **Purpose**: Individual residential units within a complex
- **Key Fields**: unitNumber, participationQuota, numberOfResidents
- **Features**: Can have separate owner and resident, parking spots, pets

#### Issue
- **Purpose**: Maintenance and service requests
- **Status Flow**: `pending` → `urgent` → `resolved`
- **Features**: Categories, locations, image attachments, unique issue codes

#### Amenity & Booking
- **Purpose**: Shared facilities and their reservations
- **Booking Status**: `pending` → `approved`/`denied` → `cancelled`
- **Features**: Time slot management, conflict detection

#### Vote & Ballot
- **Purpose**: Democratic decision-making system
- **Resolution Types**: Ordinary (50%+1), Special (75%), Unanimous (100%)
- **Features**: Weighted voting by participation quota, automated closing

#### Document
- **Purpose**: File sharing and document management
- **Features**: PDF storage, access control, signed URLs

## API Routes

### Authentication (`/auth`)

#### POST `/auth/login`
**Purpose**: User authentication and session management
```json
{
  "email": "user@example.com",
  "password": "password123",
  "deviceToken": "firebase_token", // optional
  "platform": "ios" // optional
}
```
**Response**: JWT token, user profile, unit/complex information

#### POST `/auth/register-push-token`
**Purpose**: Register device for push notifications
**Auth**: Required
```json
{
  "deviceToken": "firebase_device_token",
  "platform": "ios|android"
}
```

#### POST `/auth/unregister-push-token`
**Purpose**: Remove device from push notifications
**Auth**: Required

#### GET `/auth/`
**Purpose**: Get current user profile
**Auth**: Required

### Issues Management (`/issues`)

#### POST `/issues/`
**Purpose**: Create new maintenance/service issue
**Auth**: Required
**Roles**: Residents, Owners, Managing Agents
```json
{
  "complexId": "uuid",
  "unitId": "uuid",
  "category": "maintenance|security|noise|building|parking|water|electrical|other",
  "location": "Kitchen|Bathroom|Living Room|etc",
  "title": "Issue title",
  "description": "Detailed description",
  "images": ["base64_image_1", "base64_image_2"] // optional
}
```
**Features**: 
- Auto-generates unique issue codes
- Supports image attachments (base64 → Supabase storage)
- Sends push notifications to managing agents

#### GET `/issues/`
**Purpose**: List issues with filtering and pagination
**Auth**: Required
**Query Parameters**:
- `complexId`: Filter by complex
- `status`: Filter by issue status
- `page`: Pagination (default: 1)
- `limit`: Items per page (default: 10)

**Access Control**:
- Managing Agents: See all issues for their complexes
- Trustees: See issues for complexes they manage
- Owners: See issues for units they own
- Residents: See only their reported issues

#### GET `/issues/:id`
**Purpose**: Get detailed issue information
**Auth**: Required
**Response**: Full issue details with signed image URLs

#### PATCH `/issues/:id/status`
**Purpose**: Update issue status
**Auth**: Required
**Roles**: Managing Agents, Trustees
```json
{
  "status": "pending|urgent|resolved"
}
```
**Features**: Sends status update notifications to issue reporter

#### PUT `/issues/:id/resolve`
**Purpose**: Mark issue as resolved
**Auth**: Required
**Roles**: Managing Agents only

#### GET `/issues/complex/:complexId`
**Purpose**: Get all issues for a specific complex with statistics
**Auth**: Required
**Features**: Groups issues by status, provides counts and analytics

### Document Management (`/document`)

#### POST `/document/upload`
**Purpose**: Upload documents (PDFs) to complex
**Auth**: Required
**Roles**: Managing Agents only
```json
{
  "title": "Document title",
  "description": "Optional description",
  "complexId": "uuid",
  "document": "base64_pdf_content"
}
```
**Features**: 
- Stores PDFs in Supabase storage
- Sends notifications to all complex residents
- Generates signed URLs for secure access

#### DELETE `/document/:documentId`
**Purpose**: Delete document and its file
**Auth**: Required
**Roles**: Managing Agents only

#### GET `/document/complex/:complexId`
**Purpose**: List all documents for a complex
**Auth**: Required
**Access Control**: All complex members can view
**Response**: Documents with signed download URLs

### Managing Agent Operations (`/managing-agent`)

#### GET `/managing-agent/complexes`
**Purpose**: List all complexes managed by the agent
**Auth**: Required
**Roles**: Managing Agents only
**Response**: Complex list with unit counts and pending issues

#### GET `/managing-agent/complexes/:complexId/units`
**Purpose**: Get all units in a complex with resident information
**Auth**: Required
**Roles**: Managing Agents only

#### POST `/managing-agent/complexes/:complexId/units`
**Purpose**: Create new unit in complex
**Auth**: Required
**Roles**: Managing Agents only
```json
{
  "unitNumber": "A101",
  "participationQuota": 25.50,
  "numberOfResidents": 2,
  "parkingSpots": ["P1", "P2"],
  "pets": "Dog"
}
```

#### POST `/managing-agent/residents`
**Purpose**: Create resident and assign to unit (all-in-one operation)
**Auth**: Required
**Roles**: Managing Agents only
```json
{
  "email": "resident@example.com",
  "fullName": "John Doe",
  "phone": "0123456789",
  "unitNumber": "A101",
  "complexId": "uuid",
  "isOwner": false,
  "participationQuota": 25.50,
  "numberOfResidents": 2,
  "pets": "Cat",
  "parkingSpots": ["P1"]
}
```

#### GET `/managing-agent/complexes/:complexId/residents`
**Purpose**: List all residents in a complex
**Auth**: Required
**Roles**: Managing Agents only

#### DELETE `/managing-agent/units/:unitId/residents/:userId`
**Purpose**: Remove resident/owner from unit
**Auth**: Required
**Roles**: Managing Agents only
**Query**: `role=resident|owner`

#### GET `/managing-agent/stats/:complexId`
**Purpose**: Get complex statistics dashboard
**Auth**: Required
**Response**: Total units, active issues, pending bookings, active votes

#### GET `/managing-agent/recent-activity/:complexId`
**Purpose**: Get recent activity feed for complex
**Auth**: Required
**Response**: Recent issues, bookings, votes, documents

#### GET `/managing-agent/residents/:residentId`
**Purpose**: Get detailed resident information
**Auth**: Required
**Roles**: Managing Agents only

### Resident Operations (`/resident`)

#### GET `/resident/profile`
**Purpose**: Get resident profile with units and complexes
**Auth**: Required
**Roles**: Residents, Owners, Trustees

#### PATCH `/resident/profile`
**Purpose**: Update resident profile information
**Auth**: Required
```json
{
  "fullName": "Updated Name",
  "phone": "0123456789",
  "countryCode": "+27"
}
```

#### GET `/resident/issues`
**Purpose**: Get issues for resident with filtering
**Auth**: Required
**Query Parameters**: `page`, `limit`, `status`, `category`

#### POST `/resident/issues`
**Purpose**: Create new issue (alternative endpoint)
**Auth**: Required
**Same as `/issues/` endpoint

#### GET `/resident/issues/:id`
**Purpose**: Get issue details for resident
**Auth**: Required

#### GET `/resident/complexes`
**Purpose**: Get all complexes where user is resident/owner/trustee
**Auth**: Required
**Response**: Complex details with user roles and amenities

#### GET `/resident/complexes/:complexId/documents`
**Purpose**: Get documents for a complex (resident view)
**Auth**: Required

### Amenities & Bookings (`/amenities`)

#### POST `/amenities/`
**Purpose**: Create new amenity
**Auth**: Required
**Roles**: Managing Agents only
```json
{
  "name": "Swimming Pool",
  "description": "Olympic size pool",
  "complexId": "uuid",
  "availability": "06:00 - 22:00 daily"
}
```

#### GET `/amenities/complex/:complexId`
**Purpose**: List all amenities for a complex
**Auth**: Required
**Access**: All complex members
**Response**: Amenities with pending booking counts

#### PUT `/amenities/:amenityId`
**Purpose**: Update amenity details
**Auth**: Required
**Roles**: Managing Agents only

#### DELETE `/amenities/:amenityId`
**Purpose**: Delete amenity (if no active bookings)
**Auth**: Required
**Roles**: Managing Agents only

#### POST `/amenities/:amenityId/bookings`
**Purpose**: Create amenity booking
**Auth**: Required
**Roles**: Residents, Owners, Trustees
```json
{
  "bookingDate": "2024-12-25",
  "startTime": "14:00",
  "endTime": "16:00"
}
```
**Features**:
- Conflict detection with existing bookings
- Automatic notifications to managing agents
- Authorization checks for complex membership

#### GET `/amenities/:amenityId/bookings`
**Purpose**: List bookings for an amenity
**Auth**: Required
**Roles**: Managing Agents, Trustees
**Query Parameters**: `status`, `page`, `limit`

#### PUT `/amenities/bookings/:bookingId/status`
**Purpose**: Approve or deny booking
**Auth**: Required
**Roles**: Managing Agents only
```json
{
  "status": "approved|denied"
}
```
**Features**: Sends status notifications to booking creator

#### GET `/amenities/my-bookings`
**Purpose**: Get user's booking history
**Auth**: Required
**Query Parameters**: `status`, `page`, `limit`

#### PUT `/amenities/bookings/:bookingId/cancel`
**Purpose**: Cancel own booking
**Auth**: Required

#### GET `/amenities/:amenityId/availability/:date`
**Purpose**: Check availability for specific date
**Auth**: Required
**Response**: Existing bookings and time slots

### Voting System (`/votes`)

#### POST `/votes/`
**Purpose**: Create new vote/resolution
**Auth**: Required
**Roles**: Managing Agents, Trustees
```json
{
  "title": "Vote Title",
  "description": "Detailed description",
  "complexId": "uuid",
  "resolutionType": "Ordinary (50% +1)|Special (75%)|Unanimous (100%)",
  "votingPeriodDays": 7,
  "supportingDocuments": ["base64_pdf_1"], // optional
  "sendNotifications": true
}
```
**Features**:
- Automatically calculates end date
- Uploads supporting documents
- Sends notifications to all complex members

#### GET `/votes/complex/:complexId`
**Purpose**: List votes for a complex
**Auth**: Required
**Access**: All complex members
**Query Parameters**: `status`, `page`, `limit`
**Response**: Votes with progress statistics and remaining time

#### GET `/votes/:voteId`
**Purpose**: Get detailed vote information
**Auth**: Required
**Response**: Vote details, statistics, user's vote status

#### POST `/votes/:voteId/ballot`
**Purpose**: Cast vote on a resolution
**Auth**: Required
**Roles**: Residents, Owners (must have unit in complex)
```json
{
  "choice": "FOR|AGAINST|ABSTAIN"
}
```
**Features**:
- One vote per user per resolution
- Weighted by unit participation quota
- Prevents double voting

#### PATCH `/votes/:voteId/close`
**Purpose**: Manually close vote before end date
**Auth**: Required
**Roles**: Managing Agents, Trustees

#### GET `/votes/:voteId/results`
**Purpose**: Get vote results
**Auth**: Required
**Access Control**:
- Managing Agents/Trustees: Full results anytime
- Residents/Owners: Results only after vote closes
**Response**: Vote statistics, outcome, voter details (for authorized users)

### Notifications (`/notifications`)

#### POST `/notifications/send-to-user`
**Purpose**: Send notification to specific user
**Auth**: Required
```json
{
  "userId": "uuid",
  "title": "Notification Title",
  "body": "Notification body",
  "data": {} // optional custom data
}
```

#### POST `/notifications/send-to-complex`
**Purpose**: Send notification to entire complex
**Auth**: Required
**Roles**: Managing Agents, Trustees
```json
{
  "complexId": "uuid",
  "title": "Notification Title",
  "body": "Notification body",
  "data": {},
  "excludeMe": true // optional
}
```

#### GET `/notifications/subscriptions`
**Purpose**: Get user's push subscriptions
**Auth**: Required

#### POST `/notifications/test`
**Purpose**: Test push notification to specific device
**Auth**: Required
```json
{
  "deviceToken": "firebase_token",
  "title": "Test",
  "body": "Test message"
}
```

## Core Services

### Push Notification Service (`firebaseAdmin.ts`)

Comprehensive notification system using Firebase Admin SDK:

#### Key Methods:
- `sendNotification(tokens, title, body, data)`: Send to multiple devices
- `sendToUser(userId, title, body, data)`: Send to specific user
- `sendToComplex(complexId, title, body, data, excludeUserId)`: Broadcast to complex
- `sendToManagingAgents(complexId, title, body, data)`: Send to management
- `sendToResidents(complexId, title, body, data, excludeUserId)`: Send to residents only
- `sendToIssueReporter(issueId, title, body, data)`: Issue-specific notifications

#### Features:
- Automatic token cleanup for invalid devices
- Complex-based notification targeting
- Role-based notification filtering
- Failure handling and retry logic

### File Upload Service (`supabaseUpload.ts`)

Handles file storage with Supabase:

#### Supported Operations:
- `uploadIssueAttachments(base64Array)`: Image uploads for issues (max 5 images)
- `uploadDocuments(base64Array)`: PDF uploads for documents (max 3 files)
- `uploadProfilePicture(base64)`: Profile image uploads
- `getSignedUrl(filePath)`: Generate secure download URLs
- `getSignedUrls(filePaths)`: Batch URL generation
- `deleteFile(filePath)`: Remove files from storage

#### Features:
- Base64 to binary conversion
- MIME type validation
- File size limits (5MB)
- Automatic file naming with UUIDs
- Folder organization (issues/, docs/, profiles/)

### Cron Scheduler (`cronScheduler.ts`)

Automated background tasks:

#### Vote Management:
- **Hourly**: Check and close expired votes
- **Twice Daily**: Send voting reminders for votes ending soon
- **Auto-notifications**: Results announcements

#### Features:
- Automatic vote closure after end date
- Result calculations and notifications
- Reminder system for active votes

### Database Services

#### Access Control Patterns:
- **Managing Agents**: Full access to their managed complexes
- **Trustees**: Read access to assigned complexes, vote management
- **Residents/Owners**: Access to their units and complex-wide information
- **Cross-validation**: All operations verify user permissions

#### Transaction Management:
- Complex operations use Prisma transactions
- Rollback on partial failures
- Consistency across related entities

## Authentication & Authorization

### JWT Token Structure:
```json
{
  "id": "user_uuid",
  "email": "user@example.com", 
  "role": "managingAgent|resident|owner|trustee",
  "fullName": "User Name"
}
```

### Role-Based Access Control:

#### Managing Agents:
- Create and manage complexes
- Create units and assign residents
- Approve/deny bookings
- Resolve issues
- Upload documents
- Create votes
- Full administrative access

#### Trustees:
- View complex information
- Create and manage votes
- Update issue statuses
- View bookings and documents
- Send notifications

#### Residents/Owners:
- Report issues
- Book amenities
- Participate in voting
- Access documents
- View complex information

### Permission Validation:
Each endpoint includes middleware to verify:
1. Valid JWT token
2. User role authorization
3. Resource ownership/access rights
4. Complex membership validation

## Error Handling

### Standardized Error Response:
```json
{
  "message": "Human readable error message",
  "errorType": "specific_error_code"
}
```

### Common Error Types:
- `missing_token`: No authorization header
- `invalid_token`: Expired or malformed JWT
- `unauthorized_role`: Insufficient permissions
- `unauthorized_complex`: No access to complex
- `missing_fields`: Required data missing
- `duplicate_*`: Unique constraint violations
- `upload_error`: File upload failures
- `server_error`: Unexpected errors

## Development Setup

### Environment Variables:
```env
DATABASE_URL=postgresql://...
DIRECT_URL=postgresql://...
JWT_SECRET=your_jwt_secret
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
FIREBASE_PROJECT_ID=your_project_id
FIREBASE_PRIVATE_KEY=your_private_key
FIREBASE_CLIENT_EMAIL=your_service_account_email
```

### Scripts:
```bash
npm run dev          # Development server with hot reload
npm run build        # TypeScript compilation
npm run start        # Production server
npm run seed         # Database seeding with sample data
```

## Deployment

### Vercel Configuration:
- Serverless function deployment
- Automatic builds from Git
- Environment variable management
- Edge caching for static assets

### Production Considerations:
- Database connection pooling
- Rate limiting for API endpoints
- CORS configuration for mobile clients
- SSL/TLS encryption
- Backup and monitoring strategies

## Testing

### Sample Data:
The seed script creates:
- Managing agent account
- Sample complex with amenities
- Multiple resident accounts with units
- Sample issues, documents, and notifications
- Test voting scenarios

### Default Credentials from seed:
- Managing Agent: `agent@example.com` / `password123`
- Trustee: `trustee@example.com` / `password123`
- Residents: `resident1@example.com`, `resident2@example.com` / `password123`
- Owner: `owner1@example.com` / `password123`

